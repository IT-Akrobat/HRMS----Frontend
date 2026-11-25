import {
  ArrowDownCircle,
  ArrowUpCircle,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Filter,
  LogIn,
  MapPin,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import Modal from "../../components/common/Modal";
import DatePicker from "../../components/layout/DatePicker";
import { apiClient } from "../../services/apiClient";
import {
  parseLocalISODate,
  parseServerDate,
  toLocalISODate,
} from "../../utils/date";
import {
  geocodeQueue,
  isEnglishText,
  placeKey,
  reverseGeocode,
  sanitizeAddress,
  translateAddress,
  translateQueue,
} from "../../utils/Geocode";

// ---------------------------------------------------------------------
// Backend contract (app/audit_logs/routes.py — VIEW_AUDIT_LOGS, which
// SUPER ADMIN always has via the require_permission() bypass):
//   GET /audit-logs/?page&limit                 -> { records, total, page, limit }
//   GET /audit-logs/module/{module}?page&limit  -> same shape, one module
//   GET /audit-logs/action/{action}?page&limit  -> same shape, one action
//   GET /audit-logs/date/{YYYY-MM-DD}           -> { data: [...] } (no paging)
//   DELETE /audit-logs/{id}                     -> MANAGE_AUDIT_LOGS (Super Admin only)
//
// Row shape: { id, employee_id, action, module, record_id, description,
//   ip_address, user_agent, created_at, employees: { full_name, employee_id } }
//
// `description` is sometimes a plain string ("Login: name@co.com") and
// sometimes a JSON string packed by app/core/audit.py._diff() — e.g.
// {"message": "...", "target_employee_id": "...", "changes": {"status":
// {"old": "Pending", "new": "Approved"}}} — so it's parsed defensively
// wherever it's shown.
// ---------------------------------------------------------------------

const MODULES = [
  "ATTENDANCE",
  "AUDIT_LOGS",
  "AUTH",
  "DOCUMENTS",
  "EMPLOYEE",
  "LEAVE",
  "PAYROLL",
];

const ACTION_META = {
  CREATE: { icon: Plus, text: "text-blue-600", bg: "bg-blue-50" },
  APPLY: { icon: Plus, text: "text-blue-600", bg: "bg-blue-50" },
  UPDATE: { icon: Pencil, text: "text-amber-600", bg: "bg-amber-50" },
  ADMIN_CREATE: { icon: Plus, text: "text-blue-600", bg: "bg-blue-50" },
  ADMIN_UPDATE: { icon: Pencil, text: "text-amber-600", bg: "bg-amber-50" },
  DELETE: { icon: Trash2, text: "text-orange-600", bg: "bg-orange-50" },
  LOGIN: { icon: LogIn, text: "text-violet-600", bg: "bg-violet-50" },
  APPROVED: { icon: ArrowUpCircle, text: "text-blue-600", bg: "bg-blue-50" },
  REJECTED: {
    icon: ArrowDownCircle,
    text: "text-orange-600",
    bg: "bg-orange-50",
  },
  CHECK_IN: { icon: ArrowUpCircle, text: "text-blue-600", bg: "bg-blue-50" },
  CHECK_OUT: {
    icon: ArrowDownCircle,
    text: "text-slate-500",
    bg: "bg-slate-100",
  },
  SITE_VISIT_ARRIVE: {
    icon: MapPin,
    text: "text-orange-600",
    bg: "bg-orange-50",
  },
  SITE_VISIT_DEPART: {
    icon: MapPin,
    text: "text-slate-500",
    bg: "bg-slate-100",
  },
};

// The two site-visit check-in/check-out actions (app/attendance/services.py
// ::arrive_at_site / depart_site) — used both for the "Site Visit" quick
// filter below (matched together, since a visit is arrive OR depart, never
// both in one row) and to give them a shared "Site Visit" label instead of
// the raw SITE_VISIT_ARRIVE / SITE_VISIT_DEPART action name.
const SITE_VISIT_ACTIONS = ["SITE_VISIT_ARRIVE", "SITE_VISIT_DEPART"];

function actionMeta(action) {
  return (
    ACTION_META[(action || "").toUpperCase()] || {
      icon: ClipboardList,
      text: "text-slate-500",
      bg: "bg-slate-100",
    }
  );
}

// Row label shown in the Action badge — "Site Visit" for both the arrive
// and depart events (which site / how long is already in the Description
// column), everything else keeps its raw action name.
function actionLabel(action) {
  return SITE_VISIT_ACTIONS.includes((action || "").toUpperCase())
    ? "Site Visit"
    : action;
}

// description can be plain text, or JSON packed by record_audit_log's
// _diff(). Normalize both into { message, changes, targetEmployeeId }.
function parseDescription(raw) {
  if (!raw) return { message: "", changes: null, targetEmployeeId: null };
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return {
        message: parsed.message || "",
        changes: parsed.changes || null,
        targetEmployeeId: parsed.target_employee_id || null,
        targetEmployeeName: parsed.target_employee_name || null,
        targetEmployeeCode: parsed.target_employee_code || null,
      };
    }
  } catch {
    // not JSON — plain description string
  }
  return { message: raw, changes: null, targetEmployeeId: null };
}

// Every field in a CHECK_IN/CHECK_OUT description's `changes` comes from
// record_audit_log's diff (see app/core/audit.py -> _diff), which stores
// {old, new} pairs, not the raw value — unwrap to .new so callers always
// get a plain string/number.
function diffValue(v) {
  if (v && typeof v === "object" && "new" in v) return v.new;
  return v;
}

// Pulls the check-in/check-out coordinates (if any) out of a log row, the
// same way the dashboard's Recent Activity panel does. Most rows (LOGIN,
// LEAVE, PAYROLL, etc.) simply have none — only ATTENDANCE CHECK_IN /
// CHECK_OUT entries carry a GPS fix, so this returns { lat: null, lon:
// null } for everything else and the Location column shows "—".
function extractCoords(log) {
  let details = null;
  if (typeof log.description === "string") {
    try {
      details = JSON.parse(log.description);
    } catch {
      details = null;
    }
  } else if (log.description && typeof log.description === "object") {
    details = log.description;
  }

  const changes = details?.changes || {};
  const rawLat =
    diffValue(changes.check_in_latitude) ??
    diffValue(changes.check_out_latitude) ??
    diffValue(changes.latitude) ??
    details?.check_in_latitude ??
    details?.check_out_latitude ??
    details?.latitude ??
    null;
  const rawLon =
    diffValue(changes.check_in_longitude) ??
    diffValue(changes.check_out_longitude) ??
    diffValue(changes.longitude) ??
    details?.check_in_longitude ??
    details?.check_out_longitude ??
    details?.longitude ??
    null;

  const lat = rawLat != null && rawLat !== "" ? Number(rawLat) : null;
  const lon = rawLon != null && rawLon !== "" ? Number(rawLon) : null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { lat: null, lon: null };
  }
  return { lat, lon };
}

// Pulls the already-resolved address string (see CheckInRequest.address /
// attendance.check_in_address, check_out_address) straight out of the log
// row, the same way extractCoords() pulls the coordinates. When present,
// callers should show this directly instead of re-geocoding lat/lon
// themselves — it's exactly what the employee saw on screen at the time,
// and re-geocoding independently later can land on a different (usually
// worse) result if the provider that answered originally isn't
// available/consistent on this later call. Returns null for older rows
// recorded before this field existed, or for non-attendance log types —
// callers fall back to live reverse-geocoding via geocodeQueue in that case.
function extractStoredAddress(log) {
  let details = null;
  if (typeof log.description === "string") {
    try {
      details = JSON.parse(log.description);
    } catch {
      details = null;
    }
  } else if (log.description && typeof log.description === "object") {
    details = log.description;
  }

  const changes = details?.changes || {};
  const address =
    diffValue(changes.check_in_address) ??
    diffValue(changes.check_out_address) ??
    diffValue(changes.address) ??
    details?.check_in_address ??
    details?.check_out_address ??
    details?.address ??
    null;

  return typeof address === "string" && address.trim() ? address : null;
}

// Resolves a raw stored address for display: English text passes
// through untouched; non-English text shows its translated version once
// translateQueue has resolved it, or a sanitized (non-English parts
// stripped) version in the meantime so nothing untranslated ever shows.
function resolveStoredAddress(storedAddress, translatedAddresses) {
  if (!storedAddress) return null;
  if (isEnglishText(storedAddress)) return storedAddress;
  return translatedAddresses[storedAddress] || sanitizeAddress(storedAddress);
}

function initials(name) {
  if (!name) return "?";
  return name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

function Avatar({ person, className }) {
  return person?.profile_photo ? (
    <img
      src={person.profile_photo}
      alt={person.full_name}
      className={`${className} object-cover shrink-0`}
    />
  ) : (
    <div
      className={`${className} bg-orange-100 text-orange-700 font-semibold flex items-center justify-center shrink-0`}
    >
      {initials(person?.full_name)}
    </div>
  );
}

function formatDateTime(dateStr) {
  if (!dateStr) return "—";
  const d = parseServerDate(dateStr);
  if (!d) return "—";
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const PAGE_SIZE = 20;

export default function SecurityAuditLogs() {
  const [records, setRecords] = useState(null); // null = loading
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [module, setModule] = useState("");
  // Separate from `module` since it hits a different backend route
  // (/audit-logs/action/{action}) rather than /audit-logs/module/{module}.
  // Only one of module / actionFilter is ever active at a time.
  const [actionFilter, setActionFilter] = useState("");
  const [search, setSearch] = useState("");
  // "YYYY-MM-DD" (the viewer's local day) or "" for no date filter. Works
  // together with the Check In / Check Out / module chips.
  const [dateFilter, setDateFilter] = useState("");
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState("");

  // Reverse-geocoded "Building, Area, City, State" per unique check-in/out
  // coordinate on this page, keyed by placeKey(lat, lon) — see
  // src/utils/Geocode.jsx. Populated lazily once records load; rows with
  // no GPS fix (LOGIN, LEAVE, PAYROLL, etc.) never get an entry here and
  // just show "—" in the Location column.
  const [placeCache, setPlaceCache] = useState({});

  // Translated ("...Chinese/Tamil/etc..." -> English) versions of
  // check_in_address/check_out_address values pulled straight from the
  // DB, keyed by the original raw stored string (not by log id — several
  // rows often share the same check-in spot, so this avoids translating
  // the same text twice). Populated lazily via translateQueue below;
  // sanitizeAddress() is shown in the meantime so nothing non-English
  // ever flashes on screen while a translation is in flight.
  const [translatedAddresses, setTranslatedAddresses] = useState({});

  function load() {
    setRecords(null);
    setError("");
    const params = new URLSearchParams({
      page: String(page),
      limit: String(PAGE_SIZE),
    });

    // Local-day -> UTC range, so "Oct 1" means Oct 1 where the viewer is.
    if (dateFilter) {
      const [y, m, d] = dateFilter.split("-").map(Number);
      params.set("start", new Date(y, m - 1, d).toISOString());
      params.set("end", new Date(y, m - 1, d + 1).toISOString());
    }

    const path = actionFilter
      ? `/audit-logs/action/${encodeURIComponent(actionFilter)}?${params.toString()}`
      : module
        ? `/audit-logs/module/${encodeURIComponent(module)}?${params.toString()}`
        : `/audit-logs/?${params.toString()}`;

    apiClient
      .get(path)
      .then((res) => {
        const rows = res?.data?.records || [];
        setRecords(rows);
        setTotal(res?.data?.total || 0);

        // Geocode every unique coordinate pair on this page, once, rather
        // than per-render — throttled to Nominatim's 1 req/sec limit.
        // Rows recorded after the check_in_address/check_out_address
        // columns were added (sql/033.sql) already carry the exact
        // address the employee saw — skip those entirely rather than
        // re-deriving a (possibly different) one live.
        const uniqueCoords = new Map();
        for (const row of rows) {
          if (extractStoredAddress(row)) continue;
          const { lat, lon } = extractCoords(row);
          if (lat == null || lon == null) continue;
          const key = placeKey(lat, lon);
          if (!key || uniqueCoords.has(key)) continue;
          uniqueCoords.set(key, { key, lat, lon });
        }
        geocodeQueue(Array.from(uniqueCoords.values()), (key, label) => {
          setPlaceCache((prev) => ({ ...prev, [key]: label }));
        });

        // Rows that DO have a stored address (skipped above) may still
        // contain non-English text if it was captured before the
        // English-only geocoding fix — translate those, once each,
        // keyed by the raw text so repeat spots aren't re-translated.
        const addressesNeedingTranslation = new Map();
        for (const row of rows) {
          const addr = extractStoredAddress(row);
          if (
            addr &&
            !isEnglishText(addr) &&
            !addressesNeedingTranslation.has(addr)
          ) {
            addressesNeedingTranslation.set(addr, { key: addr, text: addr });
          }
        }
        translateQueue(
          Array.from(addressesNeedingTranslation.values()),
          (key, translated) => {
            setTranslatedAddresses((prev) => ({ ...prev, [key]: translated }));
          },
        );
      })
      .catch((err) => {
        setRecords([]);
        setTotal(0);
        setError(err.message || "Unable to load audit logs.");
      });
  }

  useEffect(load, [page, module, actionFilter, dateFilter]);

  const filtered = useMemo(() => {
    if (!records) return null;
    if (!search.trim()) return records;
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      const name = r.employees?.full_name?.toLowerCase() || "";
      const action = (r.action || "").toLowerCase();
      const desc = parseDescription(r.description).message.toLowerCase();
      return name.includes(q) || action.includes(q) || desc.includes(q);
    });
  }, [records, search]);

  const todayCount = useMemo(() => {
    if (!records) return 0;
    const today = new Date().toDateString();
    return records.filter(
      (r) => parseServerDate(r.created_at)?.toDateString() === today,
    ).length;
  }, [records]);

  const loginCount = useMemo(() => {
    if (!records) return 0;
    return records.filter((r) => r.action === "LOGIN").length;
  }, [records]);

  // Which SITE_VISIT_ARRIVE rows (by id) are still open, i.e. have no
  // SITE_VISIT_DEPART after them — shown as "In Progress" instead of a
  // plain action badge. record_id on these rows is the day's attendance_id
  // (see arrive_at_site/depart_site), which every visit logged that day
  // shares, so it can't pair an exact arrive with its depart — the closest
  // signal the audit trail itself offers is "same employee, in time order"
  // within whatever page of logs is currently loaded.
  const openSiteVisitIds = useMemo(() => {
    if (!records) return new Set();
    const byEmployee = new Map();
    for (const r of records) {
      if (!SITE_VISIT_ACTIONS.includes((r.action || "").toUpperCase())) {
        continue;
      }
      const key = r.employee_id || "unknown";
      if (!byEmployee.has(key)) byEmployee.set(key, []);
      byEmployee.get(key).push(r);
    }

    const openIds = new Set();
    for (const rows of byEmployee.values()) {
      const sorted = [...rows].sort(
        (a, b) => new Date(a.created_at) - new Date(b.created_at),
      );
      let openArriveId = null;
      for (const r of sorted) {
        if (r.action === "SITE_VISIT_ARRIVE") openArriveId = r.id;
        else if (r.action === "SITE_VISIT_DEPART") openArriveId = null;
      }
      if (openArriveId) openIds.add(openArriveId);
    }
    return openIds;
  }, [records]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div>
      {/* Title + date filter. On phones the filter drops below the title
          and spans the full width; the calendar opens as a popover right
          under the field (same shared DatePicker as the other pages). */}
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-800">
            Audit Logs
          </h1>
          <p className="hidden lg:block text-sm text-slate-500 mt-1">
            Full trail of who did what, across every module — company-wide.
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
          <DatePicker
            bordered
            clearable
            overlay
            value={dateFilter}
            max={toLocalISODate()}
            placeholder="Filter by date"
            onChange={(iso) => {
              setDateFilter(iso);
              setPage(1);
            }}
            className="flex-1 sm:flex-none sm:w-48"
          />
          <button
            type="button"
            onClick={() => {
              setDateFilter(
                dateFilter === toLocalISODate() ? "" : toLocalISODate(),
              );
              setPage(1);
            }}
            className={`shrink-0 h-9 px-4 rounded-lg text-sm font-medium border transition-colors ${
              dateFilter === toLocalISODate()
                ? "bg-orange-500 border-orange-500 text-white"
                : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
            }`}
          >
            Today
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-4 text-sm text-orange-600 bg-orange-50 border border-orange-100 rounded-lg px-4 py-2.5">
          {error}
        </div>
      )}

      {/* <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <StatCard
          icon={ClipboardList}
          label="Total logged events"
          value={total}
          loading={records === null}
        />
        <StatCard
          icon={Shield}
          label="Events on this page"
          value={records?.length ?? 0}
          loading={records === null}
          color="blue"
        />
        <StatCard
          icon={LogIn}
          label="Logins on this page"
          value={loginCount}
          loading={records === null}
          color="purple"
        />
      </div> */}

      <div className="bg-white rounded-xl border border-slate-200">
        {/* Filters */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 sm:px-5 py-3 sm:py-4 border-b border-slate-100">
          <div className="flex items-center gap-2 overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 pb-0.5 order-2 sm:order-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <div className="flex items-center gap-1.5 text-xs text-slate-400 shrink-0 pr-1">
              <Filter size={13} /> Module
            </div>
            <button
              onClick={() => {
                setModule("");
                setActionFilter("");
                setPage(1);
              }}
              className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                module === "" && actionFilter === ""
                  ? "bg-orange-500 border-orange-500 text-white"
                  : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              All
            </button>
            <button
              onClick={() => {
                setModule("");
                setActionFilter("CHECK_IN");
                setPage(1);
              }}
              className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                actionFilter === "CHECK_IN"
                  ? "bg-orange-500 border-orange-500 text-white"
                  : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              Check In
            </button>
            <button
              onClick={() => {
                setModule("");
                setActionFilter("CHECK_OUT");
                setPage(1);
              }}
              className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                actionFilter === "CHECK_OUT"
                  ? "bg-orange-500 border-orange-500 text-white"
                  : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              Check Out
            </button>
            <button
              onClick={() => {
                setModule("");
                setActionFilter("LATE");
                setPage(1);
              }}
              className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                actionFilter === "LATE"
                  ? "bg-orange-500 border-orange-500 text-white"
                  : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              Late
            </button>
            <button
              onClick={() => {
                setModule("");
                setActionFilter(SITE_VISIT_ACTIONS.join(","));
                setPage(1);
              }}
              className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                actionFilter === SITE_VISIT_ACTIONS.join(",")
                  ? "bg-orange-500 border-orange-500 text-white"
                  : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              Site Visit
            </button>
            {MODULES.map((m) => (
              <button
                key={m}
                onClick={() => {
                  setModule(m);
                  setActionFilter("");
                  setPage(1);
                }}
                className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                  module === m && actionFilter === ""
                    ? "bg-orange-500 border-orange-500 text-white"
                    : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                }`}
              >
                {m.replace("_", " ")}
              </button>
            ))}
          </div>

          <div className="w-full sm:w-auto shrink-0 order-1 sm:order-none">
            <div className="relative w-full sm:w-64">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search this page..."
                className="w-full pl-8 pr-3 py-2 text-sm border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-orange-500/30"
              />
            </div>
          </div>
        </div>

        {/* Active date filter summary */}
        {dateFilter && (
          <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-2 bg-orange-50/70 border-b border-orange-100 text-xs text-orange-700">
            <span className="truncate">
              Showing events on{" "}
              <span className="font-semibold">
                {parseLocalISODate(dateFilter)?.toLocaleDateString("en-US", {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })}
              </span>
              {records !== null && <> · {total} total</>}
            </span>
            <button
              type="button"
              onClick={() => {
                setDateFilter("");
                setPage(1);
              }}
              className="shrink-0 font-semibold hover:underline"
            >
              Clear
            </button>
          </div>
        )}

        {/* Table */}
        {filtered === null ? (
          <div className="p-5 space-y-3">
            {[1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="h-14 bg-slate-100 rounded animate-pulse"
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="h-56 flex flex-col items-center justify-center text-center px-6">
            <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mb-3">
              <ClipboardList size={20} className="text-slate-300" />
            </div>
            <p className="text-sm font-medium text-slate-600">
              No matching audit events.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop / tablet table — unchanged */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-400 border-b border-slate-100">
                    <th className="font-medium px-5 py-3">Actor</th>
                    <th className="font-medium px-3 py-3">Module</th>
                    <th className="font-medium px-3 py-3">Action</th>
                    <th className="font-medium px-3 py-3">Description</th>
                    <th className="font-medium px-3 py-3">Location</th>
                    <th className="font-medium px-3 py-3">IP Address</th>
                    <th className="font-medium px-3 py-3 text-right">When</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((log) => {
                    const meta = actionMeta(log.action);
                    const ActionIcon = meta.icon;
                    const { message } = parseDescription(log.description);
                    const { lat, lon } = extractCoords(log);
                    const storedAddress = extractStoredAddress(log);
                    const place =
                      resolveStoredAddress(
                        storedAddress,
                        translatedAddresses,
                      ) ||
                      (lat != null && lon != null
                        ? placeCache[placeKey(lat, lon)]
                        : null);
                    // While a fresh coordinate is still being reverse-geocoded
                    // (placeCache hasn't caught up yet), show the raw fix
                    // rather than a blank cell.
                    const locationText =
                      place ||
                      (lat != null && lon != null
                        ? `${lat.toFixed(4)}, ${lon.toFixed(4)}`
                        : "—");
                    const isOpenVisit = openSiteVisitIds.has(log.id);

                    return (
                      <tr
                        key={log.id}
                        onClick={() => setSelected(log)}
                        className="cursor-pointer hover:bg-slate-50"
                      >
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-2.5">
                            <Avatar
                              person={log.employees}
                              className="w-7 h-7 rounded-full text-[10px]"
                            />
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-slate-700 truncate">
                                {log.employees?.full_name || "System"}
                              </p>
                              <p className="text-xs text-slate-400 truncate">
                                {log.employees?.employee_id || "—"}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <span className="text-xs font-medium text-slate-500 bg-slate-100 px-2 py-1 rounded-md">
                            {log.module}
                          </span>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full ${meta.bg} ${meta.text}`}
                            >
                              <ActionIcon size={12} />
                              {actionLabel(log.action)}
                            </span>
                            {isOpenVisit && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full text-blue-600 bg-blue-50">
                                In Progress
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3 max-w-xs">
                          <p className="text-sm text-slate-600 truncate">
                            {message || "—"}
                          </p>
                        </td>
                        <td className="px-3 py-3 max-w-[220px]">
                          <p
                            className="text-xs text-slate-500 truncate"
                            title={locationText}
                          >
                            {locationText}
                          </p>
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-400 whitespace-nowrap">
                          {log.ip_address || "—"}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-400 text-right whitespace-nowrap">
                          {formatDateTime(log.created_at)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile card list */}
            <div className="sm:hidden divide-y divide-slate-100">
              {filtered.map((log) => {
                const meta = actionMeta(log.action);
                const ActionIcon = meta.icon;
                const { message } = parseDescription(log.description);
                const isOpenVisit = openSiteVisitIds.has(log.id);

                return (
                  <div
                    key={log.id}
                    onClick={() => setSelected(log)}
                    className="px-4 py-3.5 active:bg-slate-50"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        person={log.employees}
                        className="w-9 h-9 rounded-full text-xs"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-700 truncate">
                          {log.employees?.full_name || "System"}
                        </p>
                        <p className="text-xs text-slate-400 truncate">
                          {log.employees?.employee_id || "—"} ·{" "}
                          {formatDateTime(log.created_at)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 mt-2.5 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full ${meta.bg} ${meta.text}`}
                      >
                        <ActionIcon size={12} />
                        {actionLabel(log.action)}
                      </span>
                      {isOpenVisit && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full text-blue-600 bg-blue-50">
                          In Progress
                        </span>
                      )}
                      <span className="text-xs font-medium text-slate-500 bg-slate-100 px-2 py-1 rounded-md">
                        {log.module}
                      </span>
                    </div>

                    {message && (
                      <p className="text-sm text-slate-600 mt-2 line-clamp-2">
                        {message}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Pagination */}
        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between px-5 py-3 border-t border-slate-100">
            <p className="text-xs text-slate-400">
              Page {page} of {totalPages} · {total} total
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-40"
              >
                <ChevronLeft size={14} />
              </button>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-40"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Detail modal */}
      <Modal
        open={!!selected}
        onClose={() => setSelected(null)}
        title="Audit Log Detail"
        subtitle={
          selected
            ? `${selected.module} · ${actionLabel(selected.action)}${
                openSiteVisitIds.has(selected.id) ? " · In Progress" : ""
              }`
            : ""
        }
      >
        {selected && <AuditDetail log={selected} />}
      </Modal>
    </div>
  );
}

function AuditDetail({ log }) {
  const {
    message,
    changes,
    targetEmployeeId,
    targetEmployeeName,
    targetEmployeeCode,
  } = parseDescription(log.description);

  // Resolve the same way the table row does — this modal doesn't have
  // access to SecurityAuditLogs' placeCache, so it looks the coordinate
  // up fresh (cheap: reverseGeocode's own in-memory/localStorage cache
  // means this is instant if the row's already been geocoded on the
  // table, and only does one live request otherwise).
  // Prefer the address stored at check-in/check-out time (see
  // check_in_address/check_out_address, sql/033.sql) — that's exactly
  // what the employee saw on screen. Only fall back to a live
  // reverse-geocode for older rows recorded before that field existed,
  // where there's nothing stored to show.
  const { lat, lon } = extractCoords(log);
  const storedAddress = extractStoredAddress(log);
  const [place, setPlace] = useState(
    storedAddress && isEnglishText(storedAddress)
      ? storedAddress
      : sanitizeAddress(storedAddress),
  );
  useEffect(() => {
    let cancelled = false;
    if (storedAddress) {
      if (isEnglishText(storedAddress)) {
        setPlace(storedAddress);
      } else {
        // Show the sanitized (non-English parts stripped) version
        // immediately, then upgrade to the translated version once the
        // translation call resolves — translateAddress's own module-level
        // cache means this is instant if the same spot was already
        // translated on the table behind this modal.
        setPlace(sanitizeAddress(storedAddress));
        translateAddress(storedAddress).then((translated) => {
          if (!cancelled && translated) setPlace(translated);
        });
      }
    } else if (lat != null && lon != null) {
      reverseGeocode(lat, lon).then((label) => {
        if (!cancelled) setPlace(label);
      });
    } else {
      setPlace(null);
    }
    return () => {
      cancelled = true;
    };
  }, [lat, lon, storedAddress]);

  const locationText =
    place ||
    (lat != null && lon != null ? `${lat.toFixed(4)}, ${lon.toFixed(4)}` : "—");

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 text-sm">
        <Field label="Actor" value={log.employees?.full_name || "System"} />
        <Field label="Employee ID" value={log.employees?.employee_id || "—"} />
        <Field label="Timestamp" value={formatDateTime(log.created_at)} />
        <Field label="IP Address" value={log.ip_address || "—"} />
        <Field label="Record ID" value={log.record_id || "—"} mono />
        <Field label="Location" value={locationText} />
        {targetEmployeeId && (
          <Field
            label="Target Employee"
            value={
              targetEmployeeName
                ? `${targetEmployeeName}${targetEmployeeCode ? ` (${targetEmployeeCode})` : ""}`
                : targetEmployeeId
            }
            mono={!targetEmployeeName}
          />
        )}
      </div>

      {message && (
        <div>
          <p className="text-xs font-medium text-slate-500 mb-1">Description</p>
          <p className="text-sm text-slate-700 bg-slate-50 rounded-lg px-3 py-2.5">
            {message}
          </p>
        </div>
      )}

      {changes && (
        <div>
          <p className="text-xs font-medium text-slate-500 mb-1.5">
            Field changes
          </p>
          <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
            {Object.entries(changes).map(([field, diff]) => {
              // Defensive: a `changes` entry is normally shaped
              // {old, new}, but older audit rows (logged before the
              // creation-event fix in app/core/audit.py::_diff) can
              // still have a raw value here instead — including `null`
              // itself, which crashed this modal outright since
              // `diff.old` doesn't exist on `null`. Treat anything that
              // isn't a proper {old, new} object as a bare "new" value.
              const isDiffShape =
                diff !== null && typeof diff === "object" && "new" in diff;
              const oldVal = isDiffShape ? diff.old : undefined;
              const newVal = isDiffShape ? diff.new : diff;

              // Timestamp fields (e.g. check_out_time, updated_at) are
              // stored as raw UTC ISO strings. Format them the same way
              // as the "Timestamp" field above instead of printing the
              // raw string as-is.
              const isDateField = /_time$|_at$/i.test(field);
              const displayOld =
                isDateField && oldVal
                  ? formatDateTime(oldVal)
                  : String(oldVal ?? "—");
              const displayNew =
                isDateField && newVal
                  ? formatDateTime(newVal)
                  : String(newVal ?? "—");

              return (
                <div
                  key={field}
                  className="flex items-center justify-between px-3 py-2 text-xs"
                >
                  <span className="font-medium text-slate-500 capitalize">
                    {field.replace(/_/g, " ")}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="text-orange-500 line-through">
                      {displayOld}
                    </span>
                    <span className="text-slate-300">→</span>
                    <span className="text-blue-600 font-medium">
                      {displayNew}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {log.user_agent && (
        <div>
          <p className="text-xs font-medium text-slate-500 mb-1">User Agent</p>
          <p className="text-xs text-slate-400 break-all">{log.user_agent}</p>
        </div>
      )}
    </div>
  );
}

function Field({ label, value, mono }) {
  return (
    <div>
      <p className="text-xs text-slate-400">{label}</p>
      <p
        className={`text-sm text-slate-700 ${mono ? "font-mono text-xs" : ""}`}
      >
        {value}
      </p>
    </div>
  );
}
