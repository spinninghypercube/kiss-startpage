//go:build devpreview

package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestDevAccountStableNativeCredential(t *testing.T) {
	a := newAuthTestApp(t, "alternate", "unchanged")
	filename := filepath.Join(t.TempDir(), "login.json")
	if err := a.ensureDevAccount(filename); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(filename)
	if err != nil {
		t.Fatal(err)
	}
	var login struct{ Username, Password string }
	if err := json.Unmarshal(before, &login); err != nil {
		t.Fatal(err)
	}
	if login.Username != "dev" || !verifyPassword(login.Password, usersMap(a.getUsersPayload())["dev"]) {
		t.Fatal("generated credential does not authenticate the native account")
	}
	if !verifyPassword("unchanged", usersMap(a.getUsersPayload())["alternate"]) {
		t.Fatal("alternate account changed")
	}
	info, _ := os.Stat(filename)
	if info.Mode().Perm() != 0600 {
		t.Fatal("credential must be private")
	}
	if err := a.ensureDevAccount(filename); err != nil {
		t.Fatal(err)
	}
	after, _ := os.ReadFile(filename)
	if string(before) != string(after) {
		t.Fatal("credential rotated")
	}
}

func TestDevStateFailsClosed(t *testing.T) {
	t.Setenv("DASH_DEV_PREVIEW", "1")
	t.Setenv("DASH_DEV_AUTOAUTH", "1")
	a := newAuthTestApp(t, "dev", "test-password")
	t.Setenv("HOME", devStateRoot)
	for _, path := range []string{"/api/config", "/api/auth/status"} {
		r := httptest.NewRequest(http.MethodGet, "http://dev-kiss.3ld.nl"+path, nil)
		r.RemoteAddr = "127.0.0.1:12345"
		r.Header.Set("X-Forwarded-Proto", "https")
		r.Header.Set("X-KISS-Dev-Proxy-Peer", "192.168.68.86")
		w := httptest.NewRecorder()
		if err := a.autoAuthenticateDev(w, r); err != nil {
			t.Fatal(err)
		}
		if len(w.Result().Cookies()) != 0 || len(a.sessions) != 0 {
			t.Fatal("noncanonical state authenticated")
		}
	}
	root := t.TempDir()
	link := filepath.Join(t.TempDir(), "linked")
	if err := os.Symlink(root, link); err != nil {
		t.Fatal(err)
	}
	if canonicalDevPath(link, link) {
		t.Fatal("symlink accepted as canonical")
	}
	if !canonicalDevPath(root, root) {
		t.Fatal("canonical directory rejected")
	}
}

func TestDevProxyBoundary(t *testing.T) {
	request := func() *http.Request {
		r := httptest.NewRequest(http.MethodGet, "http://dev-kiss.3ld.nl/api/auth/status", nil)
		r.RemoteAddr = "127.0.0.1:12345"
		r.Header.Set("X-Forwarded-Proto", "https")
		r.Header.Set("X-KISS-Dev-Proxy-Peer", "192.168.68.86")
		return r
	}
	if !trustedDevRequest(request()) {
		t.Fatal("trusted proxy rejected")
	}
	for _, mutate := range []func(*http.Request){
		func(r *http.Request) { r.Host = "kiss.3ld.nl" },
		func(r *http.Request) { r.Host = "dev-kiss.3ld.nl:5180" },
		func(r *http.Request) { r.RemoteAddr = "192.168.68.86:12345" },
		func(r *http.Request) { r.Header.Set("X-KISS-Dev-Proxy-Peer", "127.0.0.1") },
		func(r *http.Request) { r.Header.Set("X-KISS-Dev-Proxy-Peer", "192.168.68.99") },
		func(r *http.Request) { r.Header.Set("X-Forwarded-Proto", "http") },
		func(r *http.Request) { r.Header.Set("X-Forwarded-Proto", "https,http") },
		func(r *http.Request) { r.Header.Del("X-Forwarded-Proto") },
	} {
		r := request()
		mutate(r)
		if trustedDevRequest(r) {
			t.Fatal("untrusted request accepted")
		}
	}
}

func TestDevSessionFileBoundary(t *testing.T) {
	root := t.TempDir()
	filename := filepath.Join(root, "sessions.json")
	if !canonicalDevSessionFile(filename, filename) {
		t.Fatal("missing native session file rejected")
	}
	if canonicalDevSessionFile(filepath.Join(root, "other.json"), filename) {
		t.Fatal("noncanonical session filename accepted")
	}
	if err := os.WriteFile(filename, []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	if !canonicalDevSessionFile(filename, filename) {
		t.Fatal("canonical native session file rejected")
	}
	if err := os.Remove(filename); err != nil {
		t.Fatal(err)
	}
	outside := filepath.Join(t.TempDir(), "outside.json")
	if err := os.WriteFile(outside, []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filename); err != nil {
		t.Fatal(err)
	}
	if canonicalDevSessionFile(filename, filename) {
		t.Fatal("session file symlink escape accepted")
	}
	if err := os.Remove(outside); err != nil {
		t.Fatal(err)
	}
	if canonicalDevSessionFile(filename, filename) {
		t.Fatal("dangling session symlink mistaken for first bootstrap")
	}
	parentLink := filepath.Join(t.TempDir(), "data")
	if err := os.Symlink(root, parentLink); err != nil {
		t.Fatal(err)
	}
	missing := filepath.Join(parentLink, "missing.json")
	if canonicalDevSessionFile(missing, missing) {
		t.Fatal("missing session file under noncanonical parent accepted")
	}
}

func TestDevAutoAuthBootstrapBoundary(t *testing.T) {
	for _, method := range []string{http.MethodGet, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete, http.MethodHead, http.MethodOptions} {
		for _, path := range []string{"/api/config", "/api/auth/status", "/", "/api/version", "/api/icons/sources", "/api/config/", "/api/auth/bootstrap"} {
			r := httptest.NewRequest(method, "http://dev-kiss.3ld.nl"+path, nil)
			r.RemoteAddr = "127.0.0.1:12345"
			r.Header.Set("X-Forwarded-Proto", "https")
			r.Header.Set("X-KISS-Dev-Proxy-Peer", "192.168.68.86")
			want := method == http.MethodGet && (path == "/api/config" || path == "/api/auth/status")
			if devAutoAuthRequest(r) != want {
				t.Errorf("%s %s: bootstrap eligibility mismatch", method, path)
			}
			r.Header.Set("X-Forwarded-Proto", "http")
			if devAutoAuthRequest(r) {
				t.Errorf("%s %s: HTTP bootstrap accepted", method, path)
			}
		}
	}
}
