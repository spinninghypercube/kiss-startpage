import { normalizeHexColor, normalizeTheme } from './theme.js';

export function createId(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export function makeSafeTabId(rawValue) {
  const source = (rawValue || "tab").toString().trim().toLowerCase();
  const safe = source
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return safe || "tab";
}

function normalizeTitle(value) {
  if (typeof value !== "string") {
    return "KISS Startpage";
  }

  const trimmed = value.trim();
  return trimmed || "KISS Startpage";
}

function normalizeMigrationTabs(inputTabs) {
  const sourceTabs = Array.isArray(inputTabs) ? inputTabs : [];
  const tabs = sourceTabs
    .map((tab) => {
      const id = makeSafeTabId(tab && (tab.id || tab.label));
      const label = (tab && typeof tab.label === "string" ? tab.label.trim() : "") || id;
      return { id, label };
    })
    .filter((tab) => tab.id.length > 0);

  if (!tabs.some((tab) => tab.id === "external")) {
    tabs.unshift({ id: "external", label: "External" });
  }

  if (!tabs.some((tab) => tab.id === "internal")) {
    tabs.push({ id: "internal", label: "Internal" });
  }

  return tabs;
}

function detectTypeFromText(text) {
  const source = (text || "").toString().toLowerCase();
  if (!source) {
    return "";
  }

  if (/extern|public|internet|wan/.test(source)) {
    return "external";
  }

  if (/intern|local|lan|private/.test(source)) {
    return "internal";
  }

  return "";
}

function looksLikePrivateHost(hostname) {
  const host = (hostname || "").toLowerCase();
  if (!host) {
    return false;
  }

  if (host === "localhost" || host.endsWith(".local")) {
    return true;
  }

  if (/^10\./.test(host) || /^192\.168\./.test(host)) {
    return true;
  }

  if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host)) {
    return true;
  }

  return false;
}

function detectTypeFromUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return "";
  }

  try {
    const hostname = new URL(rawUrl.trim()).hostname;
    return looksLikePrivateHost(hostname) ? "internal" : "external";
  } catch (error) {
    return "";
  }
}

function getTabTypeById(tabs) {
  const map = new Map();
  tabs.forEach((tab) => {
    const explicit = tab.id === "external" || tab.id === "internal" ? tab.id : "";
    map.set(tab.id, explicit || detectTypeFromText(`${tab.id} ${tab.label}`));
  });
  return map;
}

function normalizeEntryLinks(entry, migrationTabs) {
  const links = {};
  const sourceLinks = entry && entry.links && typeof entry.links === "object" ? entry.links : {};
  const tabTypeById = getTabTypeById(migrationTabs);

  Object.keys(sourceLinks).forEach((key) => {
    links[key] = typeof sourceLinks[key] === "string" ? sourceLinks[key].trim() : "";
  });

  if (typeof entry.external === "string" && !links.external) {
    links.external = entry.external.trim();
  }

  if (typeof entry.internal === "string" && !links.internal) {
    links.internal = entry.internal.trim();
  }

  Object.keys(links).forEach((key) => {
    const value = links[key];
    if (!value) {
      return;
    }

    const detected =
      key === "external" || key === "internal"
        ? key
        : tabTypeById.get(key) || detectTypeFromText(key);

    if (detected && !links[detected]) {
      links[detected] = value;
    }
  });

  const unresolvedValues = Object.keys(links)
    .filter((key) => key !== "external" && key !== "internal")
    .map((key) => links[key])
    .filter(Boolean);

  unresolvedValues.forEach((value) => {
    const detected = detectTypeFromUrl(value);
    if (detected && !links[detected]) {
      links[detected] = value;
      return;
    }

    if (!links.external) {
      links.external = value;
      return;
    }

    if (!links.internal) {
      links.internal = value;
    }
  });

  if (!links.external) {
    links.external = "";
  }

  if (!links.internal) {
    links.internal = "";
  }

  return { external: links.external, internal: links.internal };
}

function uniqueId(rawValue, fallback, usedIds) {
  const raw = rawValue == null ? "" : String(rawValue).trim();
  const base = raw || fallback;
  let candidate = base;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

function normalizeButtonEntry(entry, migrationTabs, fallbackId, usedEntryIds) {
  return {
    id: uniqueId(entry && entry.id, fallbackId, usedEntryIds),
    name: entry && typeof entry.name === "string" ? entry.name : "New Button",
    icon: entry && typeof entry.icon === "string" ? entry.icon : "",
    iconData: entry && typeof entry.iconData === "string" ? entry.iconData : "",
    iconMeta: entry && entry.iconMeta && typeof entry.iconMeta === "object"
      ? {
          provider: typeof entry.iconMeta.provider === "string" ? entry.iconMeta.provider : "",
          reference: typeof entry.iconMeta.reference === "string" ? entry.iconMeta.reference : "",
          license: typeof entry.iconMeta.license === "string" ? entry.iconMeta.license : "",
          licenseUrl: typeof entry.iconMeta.licenseUrl === "string" ? entry.iconMeta.licenseUrl : "",
          sourceUrl: typeof entry.iconMeta.sourceUrl === "string" ? entry.iconMeta.sourceUrl : ""
        }
      : null,
    links: normalizeEntryLinks(entry || {}, migrationTabs)
  };
}

function normalizeGroup(group, migrationTabs, groupIndex, usedGroupIds, usedEntryIds) {
  const entries = Array.isArray(group && group.entries)
    ? group.entries.map((entry, entryIndex) =>
        normalizeButtonEntry(
          entry,
          migrationTabs,
          `button-${groupIndex + 1}-${entryIndex + 1}`,
          usedEntryIds
        )
      )
    : [];

  return {
    id: uniqueId(group && group.id, `group-${groupIndex + 1}`, usedGroupIds),
    title: group && typeof group.title === "string" ? group.title : "New Group",
    groupEnd: Boolean(group && group.groupEnd),
    buttonSolidColor: normalizeHexColor(group && group.buttonSolidColor),
    entries
  };
}

function normalizeThemePresetTheme(theme) {
  return normalizeTheme(theme || {});
}

function normalizeThemePreset(preset, fallbackIndex, prefix = "theme") {
  const name =
    preset && typeof preset.name === "string" && preset.name.trim()
      ? preset.name.trim()
      : `Theme ${fallbackIndex}`;
  return {
    id: preset && preset.id ? String(preset.id) : `${prefix}-${fallbackIndex}`,
    name,
    theme: normalizeThemePresetTheme(preset && preset.theme)
  };
}

function normalizeTab(tab, migrationTabs, fallbackLabel) {
  const usedGroupIds = new Set();
  const usedEntryIds = new Set();
  const groups = Array.isArray(tab && tab.groups)
    ? tab.groups.map((group, index) =>
        normalizeGroup(group, migrationTabs, index, usedGroupIds, usedEntryIds)
      )
    : [];
  const themePresets = Array.isArray(tab && tab.themePresets)
    ? tab.themePresets.map((preset, index) => normalizeThemePreset(preset, index + 1, tab.id || fallbackLabel))
    : [];

  const id = makeSafeTabId(tab.id || fallbackLabel);
  const labelSource =
    tab && typeof tab.label === "string" && tab.label.trim()
      ? tab.label.trim()
      : fallbackLabel || "Tab";

  return {
    id,
    label: labelSource,
    showLinkModeToggle:
      tab && Object.prototype.hasOwnProperty.call(tab, "showLinkModeToggle")
        ? Boolean(tab.showLinkModeToggle)
        : true,
    enableInternalLinks:
      tab && Object.prototype.hasOwnProperty.call(tab, "enableInternalLinks")
        ? Boolean(tab.enableInternalLinks)
        : false,
    openLinksInNewTab:
      tab && Object.prototype.hasOwnProperty.call(tab, "openLinksInNewTab")
        ? Boolean(tab.openLinksInNewTab)
        : true,
    ...normalizeTheme(tab),
    themePresets,
    groups
  };
}

function normalizeTabs(config, migrationTabs) {
  if (Array.isArray(config.dashboards) && config.dashboards.length) {
    const usedIds = new Set();
    return config.dashboards.map((source, index) => {
      const tab = normalizeTab(source, migrationTabs, `Tab ${index + 1}`);
      tab.id = uniqueId(tab.id, `tab-${index + 1}`, usedIds);
      return tab;
    });
  }

  const legacyGroups = Array.isArray(config.groups) ? config.groups : [];
  return [
    normalizeTab(
      {
        id: "dashboard-1",
        label: "Startpage 1",
        groups: legacyGroups
      },
      migrationTabs,
      "Startpage 1"
    )
  ];
}

function normalizeGlobalThemePresets(config, tabs) {
  const hasRootThemePresets =
    Boolean(config) && Object.prototype.hasOwnProperty.call(config, "themePresets");
  const sourcePresets = hasRootThemePresets
    ? Array.isArray(config.themePresets)
      ? config.themePresets
      : []
    : tabs.flatMap((tab) =>
        Array.isArray(tab && tab.themePresets) ? tab.themePresets : []
      );

  const seenIds = new Set();
  const seenNames = new Set();
  const deduped = [];
  sourcePresets.forEach((preset, index) => {
    const normalized = normalizeThemePreset(preset, index + 1);
    const normalizedId = (normalized.id || "").trim().toLowerCase();
    const normalizedName = (normalized.name || "").trim().toLowerCase();
    if ((normalizedId && seenIds.has(normalizedId)) || (normalizedName && seenNames.has(normalizedName))) {
      return;
    }
    if (normalizedId) {
      seenIds.add(normalizedId);
    }
    if (normalizedName) {
      seenNames.add(normalizedName);
    }
    deduped.push(normalized);
  });
  return deduped;
}

function normalizeConfigTheme(inputTheme, tabs) {
  // If config.theme already exists, use it; otherwise migrate from first tab or use empty
  if (inputTheme && typeof inputTheme === "object") {
    return normalizeThemePresetTheme(inputTheme);
  }
  // Migration: copy theme fields from first tab
  const firstTab = Array.isArray(tabs) && tabs.length ? tabs[0] : {};
  return normalizeThemePresetTheme(firstTab);
}

export function normalizeConfig(config) {
  const tabsToCheck = config?.dashboards ?? [];
  const source = tabsToCheck.length ? tabsToCheck : [config];
  if (!Array.isArray(tabsToCheck) || !source.every(tab =>
    Array.isArray(tab?.groups) && tab.groups.every(group =>
      Array.isArray(group?.entries) && group.entries.every(entry => entry && typeof entry === 'object' && !Array.isArray(entry))))) {
    throw new Error('Invalid dashboard configuration.');
  }
  const migrationTabs = normalizeMigrationTabs(config.tabs);
  const tabs = normalizeTabs(config, migrationTabs);
  const themePresets = normalizeGlobalThemePresets(config, tabs);
  const theme = normalizeConfigTheme(config.theme, tabs);

  return {
    title: normalizeTitle(config.title),
    theme,
    themePresets,
    dashboards: tabs
  };
}
