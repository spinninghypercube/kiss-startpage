//go:build devpreview

package main

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
)

const devStateRoot = "/var/lib/dev-previews/kiss"
const devUsername = "dev"

func canonicalDevPath(actual, expected string) bool {
	resolved, err := filepath.EvalSymlinks(actual)
	return err == nil && actual == expected && resolved == expected
}

// The native session store may be absent before the first login. Lstat keeps
// a dangling symlink from being mistaken for that legitimate missing file.
func canonicalDevSessionFile(actual, expected string) bool {
	if actual != expected || !canonicalDevPath(filepath.Dir(actual), filepath.Dir(expected)) {
		return false
	}
	info, err := os.Lstat(actual)
	if os.IsNotExist(err) {
		return true
	}
	return err == nil && info.Mode().IsRegular() && canonicalDevPath(actual, expected)
}

func (a *app) devPreviewEnabled() bool {
	return os.Getenv("DASH_DEV_PREVIEW") == "1" &&
		canonicalDevPath(os.Getenv("HOME"), devStateRoot) &&
		canonicalDevPath(a.cfg.DataDir, devStateRoot+"/data") &&
		canonicalDevPath(a.cfg.UsersFile, devStateRoot+"/data/users.json") &&
		canonicalDevPath(a.cfg.ConfigFile, devStateRoot+"/data/dashboard-config.json") &&
		canonicalDevSessionFile(a.cfg.SessionsFile, devStateRoot+"/data/sessions.json") &&
		canonicalDevPath(a.cfg.PrivateIconsDir, devStateRoot+"/private-icons")
}

func (a *app) initializeDevAccount() error {
	if !a.devPreviewEnabled() {
		return nil
	}
	return a.ensureDevAccount(devStateRoot + "/login.json")
}

// Called only after the canonical private-state gate. Never reset an existing account.
func (a *app) ensureDevAccount(filename string) error {
	if usersMap(a.getUsersPayload())[devUsername] != nil {
		return nil
	}
	var login struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	raw, err := os.ReadFile(filename)
	if os.IsNotExist(err) {
		secret := make([]byte, 32)
		if _, err = rand.Read(secret); err != nil {
			return err
		}
		login.Username = devUsername
		login.Password = base64.RawURLEncoding.EncodeToString(secret)
		raw, err = json.Marshal(login)
		if err != nil {
			return err
		}
		file, err := os.OpenFile(filename, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if err != nil {
			return err
		}
		_, err = file.Write(raw)
		closeErr := file.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
	} else if err != nil {
		return err
	} else if err = json.Unmarshal(raw, &login); err != nil {
		return err
	}
	if login.Username != devUsername || len(login.Password) < 32 {
		return fmt.Errorf("invalid private development credential")
	}
	record, err := buildPasswordRecord(login.Password)
	if err != nil {
		return err
	}
	return a.updateUsersPayload(func(payload map[string]any) error {
		if usersMap(payload)[devUsername] == nil {
			usersMap(payload)[devUsername] = record
		}
		return nil
	})
}

func (a *app) autoAuthenticateDev(w http.ResponseWriter, r *http.Request) error {
	if !devAutoAuthRequest(r) || os.Getenv("DASH_DEV_AUTOAUTH") != "1" || !a.devPreviewEnabled() {
		return nil
	}
	users := usersMap(a.getUsersPayload())
	if username := a.resolveSessionUsername(r); username != "" && users[username] != nil {
		return nil
	}
	if users[devUsername] == nil {
		return fmt.Errorf("missing private development account")
	}
	token, err := a.createSession(devUsername)
	if err != nil {
		return err
	}
	a.setSessionCookie(w, r, token)
	// Reuse the native lookup for this request, replacing only the session cookie.
	cookies := r.Cookies()
	r.Header.Del("Cookie")
	for _, cookie := range cookies {
		if cookie.Name != a.cfg.SessionCookieName {
			r.AddCookie(cookie)
		}
	}
	r.AddCookie(&http.Cookie{Name: a.cfg.SessionCookieName, Value: token})
	return nil
}

// Config is the normal root/iframe bootstrap; auth status is the edit bootstrap.
func devAutoAuthRequest(r *http.Request) bool {
	return r.Method == http.MethodGet &&
		(r.URL.Path == "/api/config" || r.URL.Path == "/api/auth/status") &&
		trustedDevRequest(r)
}

func trustedDevRequest(r *http.Request) bool {
	peer, _, _ := net.SplitHostPort(r.RemoteAddr)
	// The loopback Vite API proxy overwrites this header with its socket peer.
	return peer == "127.0.0.1" && r.Header.Get("X-KISS-Dev-Proxy-Peer") == "192.168.68.86" &&
		r.Host == "dev-kiss.3ld.nl" && r.Header.Get("X-Forwarded-Proto") == "https"
}

func (a *app) devRequestForbidden(r *http.Request) bool {
	if r.Method == http.MethodGet || r.Method == http.MethodHead || r.Method == http.MethodOptions || !a.devPreviewEnabled() {
		return false
	}
	return !trustedDevRequest(r) || r.Header.Get("Origin") != "https://dev-kiss.3ld.nl"
}
