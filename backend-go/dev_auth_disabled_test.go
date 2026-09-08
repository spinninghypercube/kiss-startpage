//go:build !devpreview

package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestProductionCannotEnableDevAuth(t *testing.T) {
	t.Setenv("DASH_DEV_PREVIEW", "1")
	t.Setenv("DASH_DEV_AUTOAUTH", "1")
	t.Setenv("HOME", "/var/lib/dev-previews/kiss")
	t.Setenv("DASH_DATA_DIR", "/var/lib/dev-previews/kiss/data")
	t.Setenv("DASH_PRIVATE_ICONS_DIR", "/var/lib/dev-previews/kiss/private-icons")
	a := &app{cfg: loadEnv(), sessions: map[string]sessionInfo{}}
	if err := a.initializeDevAccount(); err != nil {
		t.Fatal(err)
	}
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
			t.Fatal("production authenticated from dev flags")
		}
	}
}
