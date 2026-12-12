package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestDashboardReadWriteContract(t *testing.T) {
	a, token := newAuthenticatedTestApp(t, "")
	post := func(cfg any, revision string, want int) string {
		t.Helper()
		req := jsonRequest(t, "POST", "/api/config", map[string]any{"config": cfg, "revision": revision})
		req.AddCookie(&http.Cookie{Name: sessionCookieNameDefault, Value: token})
		w := httptest.NewRecorder()
		a.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("POST returned %d, want %d: %s", w.Code, want, w.Body.String())
		}
		var result struct{ Revision string }
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result.Revision
	}
	get := func(path string, want int) map[string]any {
		t.Helper()
		w := httptest.NewRecorder()
		a.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != want {
			t.Fatalf("%s returned %d, want %d", path, w.Code, want)
		}
		var result map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	for _, invalid := range []string{"{", "null", `{}`, `{"dashboards":[{"groups":[{"entries":null}]}]}`} {
		if err := os.WriteFile(a.cfg.ConfigFile, []byte(invalid), 0600); err != nil {
			t.Fatal(err)
		}
		get("/health", 503)
		get("/api/config", 503)
		post(map[string]any{"groups": []any{}}, "stale", 503)
		if raw, _ := os.ReadFile(a.cfg.ConfigFile); string(raw) != invalid {
			t.Fatal("damaged dashboard was overwritten")
		}
	}
	legacy := `{"dashboards":[{"groups":[],"themePresets":[{"name":"Old","theme":{}}]}]}`
	if err := os.WriteFile(a.cfg.ConfigFile, []byte(legacy), 0600); err != nil {
		t.Fatal(err)
	}
	get("/health", 200)
	loaded := get("/api/config", 200)
	first := loaded["revision"].(string)
	cfg := loaded["config"].(map[string]any)
	if _, exists := cfg["themePresets"]; exists {
		t.Fatal("missing root presets were shadowed")
	}
	post(nil, first, 400)
	post(map[string]any{"dashboards": []any{}}, first, 400)
	post(cfg, "", 428)
	cfg["title"] = "One"
	second := post(cfg, first, 200)
	if second == first || post(cfg, first, 200) != second {
		t.Fatal("lost response retry was not idempotent")
	}
	cfg["title"] = "Two"
	post(cfg, first, 409)
	bad := map[string]any{"iconData": "data:image/png;base64,SGVsbG8="}
	post(map[string]any{"groups": []any{map[string]any{"entries": []any{bad}}}}, second, 400)
	if get("/api/config", 200)["config"].(map[string]any)["title"] != "One" {
		t.Fatal("stale or invalid write replaced the saved dashboard")
	}
	req := httptest.NewRequest("POST", "/api/config", strings.NewReader("{}"+strings.Repeat(" ", maxJSONBytes)))
	w := httptest.NewRecorder()
	a.ServeHTTP(w, req)
	if w.Code != 413 {
		t.Errorf("oversized request returned %d", w.Code)
	}
}

func TestLogoutRequiresDurableRevocation(t *testing.T) {
	a, token := newAuthenticatedTestApp(t, "")
	request := httptest.NewRequest("POST", "/api/logout", nil)
	request.AddCookie(&http.Cookie{Name: sessionCookieNameDefault, Value: token})
	path := a.cfg.SessionsFile
	a.cfg.SessionsFile = a.cfg.DataDir // rename over a directory fails even as root
	response := httptest.NewRecorder()
	a.ServeHTTP(response, request)
	if response.Code != 500 || len(response.Result().Cookies()) > 0 || a.resolveSessionUsername(request) == "" {
		t.Fatal("logout incorrectly reported success or prevented retry")
	}
	a.cfg.SessionsFile = path
	response = httptest.NewRecorder()
	a.ServeHTTP(response, request)
	a.loadSessions()
	if response.Code != 200 || a.resolveSessionUsername(request) != "" {
		t.Fatal("retry did not durably end the session")
	}
}

func TestDamagedAccountsCannotReopenSetup(t *testing.T) {
	a, _ := newAuthenticatedTestApp(t, "")
	if err := os.WriteFile(a.cfg.UsersFile, []byte(`{"users":null}`), 0600); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	a.ServeHTTP(w, httptest.NewRequest("GET", "/api/auth/status", nil))
	if w.Code != 503 || strings.Contains(w.Body.String(), "setupRequired") {
		t.Fatal("account error treated as new installation", w.Body.String())
	}
}

func TestInvalidImages(t *testing.T) {
	for _, tc := range []struct{ mime, content string }{
		{"image/png", ""},
		{"image/png", "\x89PNG\r\n\x1a\n"},
		{"image/png", "<svg/>"},
		{"image/svg+xml", `<svg onload = "run()"/>`},
		{"image/svg+xml", "<svg/>invalid"},
		{"image/svg+xml", "<html/>"},
	} {
		if _, err := safeImageContent([]byte(tc.content), tc.mime, ""); err == nil {
			t.Errorf("accepted invalid %s: %q", tc.mime, tc.content)
		}
	}
}

func TestProviderDeadlineAndImportLimits(t *testing.T) {
	cancelled := make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/search":
			<-r.Context().Done()
			close(cancelled)
		case "/selfhst-index":
			_, _ = w.Write([]byte(`[{"Reference":"home","SVG":true}]`))
		case "/svg/home.svg":
			w.Header().Set("Content-Type", "image/svg+xml")
			_, _ = w.Write([]byte("<svg/>" + strings.Repeat(" ", maxImportedIconBytes)))
		default:
			w.Header().Set("Content-Type", "image/svg+xml")
			_, _ = w.Write([]byte("<html/>"))
		}
	}))
	defer upstream.Close()
	a, token := newAuthenticatedTestApp(t, upstream.URL)
	if err := a.saveUserIconProviders("tester", []string{"local", "iconify"}); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 250*time.Millisecond)
	defer cancel()
	req := httptest.NewRequestWithContext(ctx, "GET", "/api/icons/search?q=home", nil)
	req.AddCookie(&http.Cookie{Name: sessionCookieNameDefault, Value: token})
	w := httptest.NewRecorder()
	a.ServeHTTP(w, req)
	var results struct{ Groups []iconSearchGroup }
	if json.Unmarshal(w.Body.Bytes(), &results) != nil || len(results.Groups) != 2 || results.Groups[0].Status != "empty" || results.Groups[1].Status != "error" {
		t.Fatal("partial results lost", w.Body.String())
	}
	select {
	case <-cancelled:
	case <-time.After(time.Second):
		t.Fatal("search request was not cancelled")
	}
	if _, status, _ := a.fetchSelfhstIconData(t.Context(), "home", "svg"); status != 502 {
		t.Fatal("oversized selfh.st import accepted")
	}
	if _, status, _ := a.fetchIconifyIconData(t.Context(), "lucide:home", "svg", ""); status != 502 {
		t.Fatal("mislabeled Iconify import accepted")
	}
}
