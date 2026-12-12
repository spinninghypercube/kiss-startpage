package main

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
)

// Keep legacy groups and absent root presets intact for the browser migration.
// Never turn a malformed collection into an empty one.
func dashboardIcons(value any) (map[string]bool, bool) {
	cfg, ok := value.(map[string]any)
	if !ok || !validPresets(cfg) {
		return nil, false
	}
	tabs, ok := cfg["dashboards"].([]any)
	if !ok || len(tabs) == 0 {
		if _, exists := cfg["dashboards"]; exists && !ok {
			return nil, false
		}
		tabs = []any{cfg}
	}
	icons := make(map[string]bool)
	for _, raw := range tabs {
		tab, ok := raw.(map[string]any)
		groups, hasGroups := tab["groups"].([]any)
		if !ok || !hasGroups || !validPresets(tab) {
			return nil, false
		}
		for _, raw := range groups {
			group, ok := raw.(map[string]any)
			entries, hasEntries := group["entries"].([]any)
			if !ok || !hasEntries {
				return nil, false
			}
			for _, raw := range entries {
				entry, ok := raw.(map[string]any)
				if !ok {
					return nil, false
				}
				if links, exists := entry["links"]; exists {
					fields, ok := links.(map[string]any)
					if !ok {
						return nil, false
					}
					for _, link := range fields {
						if _, ok := link.(string); !ok {
							return nil, false
						}
					}
				}
				if data, exists := entry["iconData"]; exists {
					icon, ok := data.(string)
					if !ok {
						return nil, false
					}
					if icon != "" {
						icons[icon] = true
					}
				}
			}
		}
	}
	return icons, true
}

func validPresets(cfg map[string]any) bool {
	if theme, exists := cfg["theme"]; exists {
		if _, ok := theme.(map[string]any); !ok {
			return false
		}
	}
	if raw, exists := cfg["themePresets"]; exists {
		presets, ok := raw.([]any)
		if !ok {
			return false
		}
		for _, raw := range presets {
			preset, ok := raw.(map[string]any)
			if _, valid := preset["theme"].(map[string]any); !ok || !valid {
				return false
			}
		}
	}
	return true
}

func validEmbeddedIcon(data string) bool {
	header, encoded, ok := strings.Cut(data, ";base64,")
	if !ok || !strings.HasPrefix(header, "data:image/") || len(encoded) > base64.StdEncoding.EncodedLen(maxImportedIconBytes) {
		return false
	}
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return false
	}
	_, err = safeImageContent(raw, strings.TrimPrefix(header, "data:"), "")
	return err == nil
}

// Hash the JSON value, independent of file formatting, without introducing
// a second file that could get out of sync on restore or process restart.
func dashboardRevision(cfg any) string {
	raw, _ := json.Marshal(cfg) // decoded JSON values only
	return fmt.Sprintf("%x", sha256.Sum256(raw))
}

func (a *app) handleReadConfig(w http.ResponseWriter, health bool) {
	a.fileMu.Lock()
	cfg, ok := readJSONAny(a.cfg.ConfigFile)
	a.fileMu.Unlock()
	if _, valid := dashboardIcons(cfg); !ok || !valid {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"message": "Cannot read dashboard configuration."})
		return
	}
	if health {
		if a.getUsersPayload() == nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]any{"message": "Cannot read accounts."})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"config": cfg, "revision": dashboardRevision(cfg)})
}

func (a *app) handleSaveConfig(w http.ResponseWriter, r *http.Request, payload map[string]any) {
	username, ok := a.requireAuth(w, r, true)
	if !ok {
		return
	}
	cfg := payload["config"]
	icons, valid := dashboardIcons(cfg)
	if !valid {
		writeJSON(w, http.StatusBadRequest, map[string]any{"message": "Invalid dashboard configuration."})
		return
	}
	expected, _ := payload["revision"].(string)
	if expected == "" {
		writeJSON(w, http.StatusPreconditionRequired, map[string]any{"message": "Reload the dashboard before editing."})
		return
	}
	revision := dashboardRevision(cfg)
	status, message := a.saveDashboard(cfg, icons, expected, revision)
	if status != http.StatusOK {
		writeJSON(w, status, map[string]any{"message": message})
		return
	}
	writeJSON(w, status, map[string]any{"ok": true, "savedBy": username, "config": cfg, "revision": revision})
}

func (a *app) saveDashboard(cfg any, icons map[string]bool, expected, revision string) (int, string) {
	a.fileMu.Lock()
	defer a.fileMu.Unlock()
	current, ok := readJSONAny(a.cfg.ConfigFile)
	existing, valid := dashboardIcons(current)
	if !ok || !valid {
		return http.StatusServiceUnavailable, "Cannot read the current dashboard."
	}
	actual := dashboardRevision(current)
	if actual == revision {
		// A retry after a lost response must not conflict with its own write.
		return http.StatusOK, ""
	}
	if actual != expected {
		return http.StatusConflict, "This dashboard changed in another window."
	}
	for icon := range icons {
		if !existing[icon] && !validEmbeddedIcon(icon) {
			return http.StatusBadRequest, "Choose a valid image up to 2 MiB."
		}
	}
	if err := writeJSONAtomic(a.cfg.ConfigFile, cfg); err != nil {
		return http.StatusInternalServerError, "Failed to save configuration."
	}
	return http.StatusOK, ""
}
