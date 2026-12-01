import {
  AlarmClock,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  LogIn,
  MapPin,
  Moon,
  Pencil,
  Plus,
  Save,
  Search,
  Timer,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import Avatar from "../../components/common/Avatar";
import Modal from "../../components/common/Modal";
import SearchInput from "../../components/common/SearchInput";
import SelectDropdown from "../../components/common/SelectDropdown";
import ToggleSwitch from "../../components/common/ToggleSwitch";
import DatePicker from "../../components/layout/DatePicker";
import { useToast } from "../../context/ToastContext";
import { useAttendanceLiveUpdates } from "../../hooks/Useattendanceliveupdates";
import { apiClient } from "../../services/apiClient";
import { parseServerDate, toLocalISODate } from "../../utils/date";
import { unwrap } from "../../utils/unwrap";
// ---------------------------------------------------------------------
// Company-wide Attendance Overview for HR Admin, for a single selected
// day (defaults to today). Three real endpoints feed it:
//
//  - GET /attendance/analytics?from_date=X&to_date=X  -> the aggregate
//    counts (present/half-day/late, avg working minutes, overtime)
//    used for the donut + quick-stat cards. See get_attendance_analytics
//    in app/attendance/services.py.
//  - GET /attendance/?target_date=X&limit=200          -> the actual
//    per-employee rows for that day. Only employees who have *some*
//    attendance record (i.e. checked in) show up here — there's no
//    "Absent" row in the table itself, so "Absent" is derived as
//    (active headcount - records for the day).
//  - GET /attendance/org/site-visits                    -> today's live
//    field-staff site status, company-wide (same shape used by the
//    Super Admin Live Tracking page) — used just for "On site now".
//
// GET /employees/ supplies the active headcount used for the Absent
// figure, same list the Employee List / drill-down screen already
// loads.
// ---------------------------------------------------------------------

const STATUS_COLORS = {
  Present: { dot: "#639922", bg: "bg-blue-50", text: "text-blue-600" },
  Late: { dot: "#BA7517", bg: "bg-orange-50", text: "text-orange-600" },
  "Half Day": { dot: "#888780", bg: "bg-slate-100", text: "text-slate-500" },
  Absent: { dot: "#E24B4A", bg: "bg-orange-50", text: "text-orange-600" },
};

function formatTime(iso) {
  const d = parseServerDate(iso);
  if (!d) return "--:--";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatMinutes(minutes) {
  if (minutes == null) return "—";
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

// The edit modal edits ONLY the time half of the checkout.
//
// The record being fixed is always a specific, already-known attendance
// day (you open this from that day's row, and the date is in the modal
// subtitle), so there is nothing for a date picker to decide -- it was
// just an extra control to get past. The date part is derived in
// `checkOutDatePart` below instead, and the modal shows a single inline
// time picker.
//
// That picker is rendered inline rather than as a dropdown popover: a
// popover inside a modal gets clipped by the modal's own scroll
// container and, on short screens, opens over the footer buttons. Laid
// out inline it can't overflow anything, and the whole control is
// visible without a click.
function toLocalDatePart(iso) {
  const d = parseServerDate(iso);
  return d ? toLocalISODate(d) : "";
}

function toLocalTimePart(iso) {
  const d = parseServerDate(iso);
  if (!d) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const pad2 = (n) => String(n).padStart(2, "0");

// Compact time picker (shared by the missed-checkout and missed-check-in
// dialogs): Hour / Minute boxes you can type into directly (or nudge with
// the small up/down steppers / arrow keys) + an AM/PM
// segmented pill, all on one short row. Clicking an arrow increments or
// decrements and wraps at the ends (12 -> 1, 59 -> 0). Controlled on an
// "HH:mm" (24h) string.
function TimeSpinnerBox({ label, value, min, max, onChange }) {
  // While the box is focused we show what the user is typing (the draft);
  // otherwise it shows the committed value, zero-padded.
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");

  function nextValue(delta) {
    const base = value ?? min;
    const range = max - min + 1;
    return ((((base - min + delta) % range) + range) % range) + min;
  }
  function step(delta) {
    onChange(nextValue(delta));
  }

  return (
    <div className="flex-1 min-w-0">
      <div className="text-[11px] font-medium text-slate-500 mb-1">{label}</div>
      <div className="flex items-center h-11 rounded-lg bg-white border border-slate-200 pl-3 pr-1">
        <input
          type="text"
          inputMode="numeric"
          maxLength={2}
          aria-label={label}
          placeholder="--"
          value={focused ? draft : value != null ? pad2(value) : ""}
          onFocus={(e) => {
            setDraft(value != null ? pad2(value) : "");
            setFocused(true);
            e.target.select();
          }}
          onChange={(e) => {
            let digits = e.target.value.replace(/\D/g, "").slice(0, 2);
            let n = digits === "" ? null : Number(digits);
            // Two digits that overflow the range (e.g. "57" for an hour)
            // -> treat the last digit as a fresh start.
            if (n != null && (n > max || (digits.length === 2 && n < min))) {
              digits = digits.slice(-1);
              n = Number(digits);
            }
            setDraft(digits);
            if (n != null && n >= min && n <= max) onChange(n);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp") {
              e.preventDefault();
              step(1);
              setDraft(pad2(nextValue(1)));
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              step(-1);
              setDraft(pad2(nextValue(-1)));
            } else if (e.key === "Enter") {
              e.currentTarget.blur();
            }
          }}
          onBlur={() => setFocused(false)}
          className="flex-1 min-w-0 w-full bg-transparent text-xl font-bold text-slate-800 tabular-nums outline-none placeholder:text-slate-300"
        />
        <div className="flex flex-col">
          <button
            type="button"
            onClick={() => step(1)}
            aria-label={`Increase ${label.toLowerCase()}`}
            className="text-slate-400 hover:text-slate-700 hover:bg-slate-50 rounded px-1.5 py-0.5"
          >
            <ChevronUp size={14} />
          </button>
          <button
            type="button"
            onClick={() => step(-1)}
            aria-label={`Decrease ${label.toLowerCase()}`}
            className="text-slate-400 hover:text-slate-700 hover:bg-slate-50 rounded px-1.5 py-0.5"
          >
            <ChevronDown size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

function MeridiemToggle({ isPm, onChange }) {
  return (
    <div className="shrink-0 flex h-11 rounded-lg bg-white border border-slate-200 p-0.5 gap-0.5">
      {[false, true].map((pm) => (
        <button
          type="button"
          key={pm ? "PM" : "AM"}
          onClick={() => onChange(pm)}
          className={`px-3 rounded-md text-sm font-semibold transition-colors ${
            isPm === pm
              ? "bg-blue-950 text-white"
              : "text-slate-400 hover:bg-slate-50"
          }`}
        >
          {pm ? "PM" : "AM"}
        </button>
      ))}
    </div>
  );
}

function InlineTimePicker({ value, onChange, helperText }) {
  const [h24, minute] = (value || "").split(":").map(Number);
  const hasValue = Number.isFinite(h24) && Number.isFinite(minute);
  const hour12 = hasValue ? h24 % 12 || 12 : null;
  const isPm = hasValue ? h24 >= 12 : false;

  function emit({ nextHour12 = hour12, nextMinute = minute, nextPm = isPm }) {
    const base = (nextHour12 ?? 12) % 12;
    onChange?.(`${pad2(base + (nextPm ? 12 : 0))}:${pad2(nextMinute ?? 0)}`);
  }

  return (
    <div>
      <div className="flex items-end gap-2">
        <TimeSpinnerBox
          label="Hour"
          value={hour12}
          min={1}
          max={12}
          onChange={(n) => emit({ nextHour12: n })}
        />
        <span className="pb-2.5 text-lg font-bold text-slate-300">:</span>
        <TimeSpinnerBox
          label="Minute"
          value={minute}
          min={0}
          max={59}
          onChange={(n) => emit({ nextMinute: n })}
        />
        <MeridiemToggle isPm={isPm} onChange={(pm) => emit({ nextPm: pm })} />
      </div>
      {helperText && (
        <p className="mt-2 text-[11px] leading-snug text-slate-500">
          {helperText}
        </p>
      )}
    </div>
  );
}

// Recombines a "YYYY-MM-DD" date part + "HH:mm" time part (both local)
// back into the UTC ISO string the API expects.
//
// checkInIso, when given, guards against overnight shifts: this modal
// has no date field (see EditAttendanceModal above -- the date is
// fixed to the row being edited), so picking a checkout clock-time
// that's earlier than the check-in clock-time -- e.g. checked in 10:07
// PM, checking out 06:00 AM -- would otherwise combine onto the SAME
// calendar date as check-in, landing before it. That produced a
// negative (clamped to 0) working_minutes and an "Early Checkout"
// status for a perfectly normal overnight shift. If the combined
// instant is at or before check-in, roll it forward one day instead --
// the standard "this clock time means whichever occurrence comes after
// check-in" reading used by every shift-based time tracker.
function combineDateAndTimeToServerISOString(datePart, timePart, checkInIso) {
  if (!datePart || !timePart) return null;
  let d = new Date(`${datePart}T${timePart}:00`);
  if (isNaN(d.getTime())) return null;

  const checkIn = checkInIso ? parseServerDate(checkInIso) : null;
  if (checkIn && d.getTime() <= checkIn.getTime()) {
    d = new Date(d.getTime() + 24 * 60 * 60 * 1000);
  }

  return d.toISOString();
}

function initials(name) {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase();
}

// A record is "Late" for display purposes if it carries late_minutes,
// even though the backend still stores its underlying status as
// "Present" — matches how /attendance/analytics counts late_count
// separately from present_count.
function displayStatus(record) {
  if (record.status === "Half Day") return "Half Day";
  if ((record.late_minutes || 0) > 0) return "Late";
  return record.status || "Present";
}

// ---------------------------------------------------------------------
// Desktop timeline (Option C): one row per employee, a bar from check-in to
// check-out on a shared hour axis. Absent employees (active, no record for
// the day) get a striped empty track.
// ---------------------------------------------------------------------
function minutesFromDayStart(iso, dayStr) {
  const d = parseServerDate(iso);
  if (!d) return null;
  return (d.getTime() - new Date(`${dayStr}T00:00:00`).getTime()) / 60000;
}

function hourLabel(mins) {
  const h = Math.floor(mins / 60) % 24;
  return `${String(h).padStart(2, "0")}:00`;
}

// working_minutes is only filled in once someone checks out, so anyone still
// checked in shows 0. For those (today only) count time since check-in so
// the average and the Hours column reflect reality.
function workedMinutes(record, isToday) {
  if ((record.working_minutes || 0) > 0) return record.working_minutes;
  const start = parseServerDate(record.check_in_time);
  if (!start) return 0;
  if (record.check_out_time) {
    const end = parseServerDate(record.check_out_time);
    return end ? Math.max(0, (end - start) / 60000) : 0;
  }
  return isToday ? Math.max(0, (Date.now() - start.getTime()) / 60000) : 0;
}

const TL_GRID =
  "grid grid-cols-[230px_minmax(0,1fr)_84px_36px] gap-3 items-center px-4";

function AttendanceTimeline({ rows, dayStr, isToday, onEdit, onLogCheckIn }) {
  const nowMins = isToday
    ? (Date.now() - new Date(`${dayStr}T00:00:00`).getTime()) / 60000
    : null;

  const bars = rows.map((row) => {
    if (row.kind !== "rec") return null;
    const r = row.record;
    const start = minutesFromDayStart(r.check_in_time, dayStr);
    if (start == null) return null;
    let end = r.check_out_time
      ? minutesFromDayStart(r.check_out_time, dayStr)
      : null;
    const inProgress = end == null;
    if (inProgress) {
      end =
        nowMins != null
          ? Math.max(nowMins, start + 15)
          : start + (r.working_minutes || 30);
    }
    return { start, end: Math.max(end, start + 10), inProgress };
  });

  const valid = bars.filter(Boolean);
  let axisStart = 8 * 60;
  let axisEnd = 20 * 60;
  if (valid.length > 0) {
    const lo = Math.min(...valid.map((b) => b.start));
    const hi = Math.max(...valid.map((b) => b.end));
    axisStart = Math.max(0, Math.floor((lo - 30) / 120) * 120);
    axisEnd = Math.min(48 * 60, Math.ceil((hi + 30) / 120) * 120);
    if (axisEnd - axisStart < 8 * 60) axisEnd = axisStart + 8 * 60;
  }
  const span = axisEnd - axisStart;
  const step = span > 16 * 60 ? 240 : 120;
  const ticks = [];
  for (let m = axisStart; m <= axisEnd; m += step) ticks.push(m);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      <div
        className={`${TL_GRID} h-10 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500`}
      >
        <span>Employee</span>
        <div className="relative h-full">
          {ticks.map((m) => (
            <span
              key={m}
              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 font-medium"
              style={{ left: `${((m - axisStart) / span) * 100}%` }}
            >
              {hourLabel(m)}
            </span>
          ))}
        </div>
        <span className="text-right">Hours</span>
        <span />
      </div>

      {rows.map((row, i) => {
        const isRec = row.kind === "rec";
        const r = row.record;
        const emp = isRec ? r.employees : row.emp;
        const status = isRec ? displayStatus(r) : "Absent";
        const bar = bars[i];
        const barColor =
          status === "Late"
            ? "#b45309"
            : status === "Half Day"
              ? "#64748b"
              : "#0b1f45";
        const label = isRec
          ? `${formatTime(r.check_in_time)} – ${
              r.check_out_time ? formatTime(r.check_out_time) : "now"
            }`
          : "";
        return (
          <div
            key={isRec ? r.id : `abs-${emp?.id || emp?.employee_id}`}
            className={`${TL_GRID} h-14 border-b border-slate-100 last:border-b-0`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Avatar
                name={emp?.full_name}
                photo={emp?.profile_photo}
                size="w-8 h-8"
              />
              <div className="min-w-0" title={emp?.full_name}>
                <div className="text-[13px] font-semibold text-slate-800 truncate">
                  {emp?.full_name || "—"}
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  {emp?.employee_id || "—"}
                </div>
              </div>
            </div>

            <div
              className="relative h-[22px] rounded-md bg-slate-100"
              style={
                isRec
                  ? undefined
                  : {
                      backgroundImage:
                        "repeating-linear-gradient(90deg,#f1f5f9 0 8px,#ffffff 8px 16px)",
                    }
              }
            >
              {bar && (
                <div
                  title={`${label}${bar.inProgress ? " (in progress)" : ""}`}
                  className="absolute top-0 h-[22px] rounded-md text-white text-[11px] font-semibold flex items-center px-2 overflow-hidden whitespace-nowrap"
                  style={{
                    left: `${((bar.start - axisStart) / span) * 100}%`,
                    width: `${Math.max(((bar.end - bar.start) / span) * 100, 2.5)}%`,
                    backgroundColor: barColor,
                  }}
                >
                  {label}
                </div>
              )}
            </div>

            <span
              className={`text-xs font-semibold text-right ${
                isRec ? "text-slate-700" : "text-red-700"
              }`}
            >
              {isRec ? formatMinutes(workedMinutes(r, isToday)) : "Absent"}
            </span>

            {isRec ? (
              <button
                onClick={() => onEdit?.(r)}
                title="Edit check-in / check-out time"
                className="text-slate-400 hover:text-orange-600 hover:bg-orange-50 rounded-lg p-1.5"
              >
                <Pencil size={14} />
              </button>
            ) : (
              <button
                onClick={() => onLogCheckIn?.(emp)}
                title="Log missed check-in"
                className="text-slate-400 hover:text-orange-600 hover:bg-orange-50 rounded-lg p-1.5"
              >
                <LogIn size={14} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

const STANDARD_SHIFT_MINUTES = 480; // 8h — used only for the progress bar width

function DonutChart({ present, late, halfDay, absent }) {
  const total = present + late + halfDay + absent || 1;
  const segments = [
    { value: present, color: "#c2410c" },
    { value: late, color: "#1d4ed8" },
    { value: halfDay, color: "#122a51" },
    { value: absent, color: "#f5730b" },
  ];
  const radius = 65;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <svg viewBox="0 0 180 180" className="w-full max-w-[180px]">
      <g transform="translate(90,90) rotate(-90)">
        <circle r={radius} fill="none" stroke="#F1EFE8" strokeWidth="18" />
        {segments.map((seg, i) => {
          const fraction = seg.value / total;
          const dash = fraction * circumference;
          const el = (
            <circle
              key={i}
              r={radius}
              fill="none"
              stroke={seg.color}
              strokeWidth="18"
              strokeDasharray={`${dash} ${circumference - dash}`}
              strokeDashoffset={-offset}
            />
          );
          offset += dash;
          return el;
        })}
      </g>
    </svg>
  );
}

function AttendanceRow({ record, onEdit }) {
  const status = displayStatus(record);
  const style = STATUS_COLORS[status] || STATUS_COLORS.Present;
  const pct = record.working_minutes
    ? Math.min(
        100,
        Math.round((record.working_minutes / STANDARD_SHIFT_MINUTES) * 100),
      )
    : 0;

  return (
    <div
      className="flex items-center gap-3 px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl"
      style={{ borderLeft: `3px solid ${style.dot}` }}
    >
      <Avatar
        name={record.employees?.full_name}
        photo={record.employees?.profile_photo}
        size="w-8 h-8"
      />
      <div className="min-w-[130px] max-w-[160px]">
        <div className="text-sm font-medium text-slate-800 truncate">
          {record.employees?.full_name || "—"}
        </div>
        <div className="text-xs text-slate-400 truncate">
          {record.employees?.employee_id || "—"}
        </div>
      </div>
      <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden hidden sm:block">
        <div
          className="h-full rounded-full"
          style={{ width: `${pct}%`, backgroundColor: style.dot }}
        />
      </div>
      <span className="text-xs text-slate-500 w-32 shrink-0 text-right hidden md:block">
        {formatTime(record.check_in_time)} –{" "}
        {record.check_out_time
          ? formatTime(record.check_out_time)
          : "in progress"}
      </span>
      <span className="text-xs text-slate-500 w-16 shrink-0 text-right">
        {formatMinutes(record.working_minutes)}
      </span>
      <span
        className={`text-xs font-medium px-2.5 py-1 rounded-full shrink-0 ${style.bg} ${style.text}`}
      >
        {status}
      </span>
      <button
        onClick={() => onEdit?.(record)}
        title="Edit check-in / check-out time"
        className="shrink-0 text-slate-400 hover:text-orange-600 hover:bg-orange-50 rounded-lg p-1.5"
      >
        <Pencil size={14} />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------
// Mobile-only presentation pieces below (StatChip, AttendanceCard) and
// the `lg:hidden` block in the return statement further down. Nothing
// above this line, and none of the desktop JSX in the `hidden lg:block`
// block, is changed — same components, same two effects, same derived
// numbers feed both layouts; only the markup below switches on the
// `lg` (1024px) breakpoint, the same one Sidebar/Header already use.
// ---------------------------------------------------------------------

// Compact stat card that scrolls horizontally on mobile instead of
// sitting in the desktop's 3-column grid.
function StatChip({ icon: Icon, label, value }) {
  return (
    <div className="shrink-0 min-w-[132px] bg-white border border-slate-200 rounded-xl p-3">
      <div className="flex items-center gap-1.5 text-slate-500 text-[11px] mb-1.5">
        <Icon size={13} />
        {label}
      </div>
      <div className="text-lg font-bold text-slate-800">{value}</div>
    </div>
  );
}

// Full-width stacked card, replacing the desktop table row for narrow
// screens. Same status/progress logic as AttendanceRow above.
function AttendanceCard({ record, onEdit }) {
  const status = displayStatus(record);
  const style = STATUS_COLORS[status] || STATUS_COLORS.Present;
  const pct = record.working_minutes
    ? Math.min(
        100,
        Math.round((record.working_minutes / STANDARD_SHIFT_MINUTES) * 100),
      )
    : 0;

  return (
    <div
      className="bg-white border border-slate-200 rounded-xl p-3"
      style={{ borderLeft: `3px solid ${style.dot}` }}
    >
      <div className="flex items-start gap-2.5">
        <Avatar
          name={record.employees?.full_name}
          photo={record.employees?.profile_photo}
          size="w-9 h-9"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-medium text-slate-800 truncate">
                {record.employees?.full_name || "—"}
              </div>
              <div className="text-xs text-slate-400 truncate">
                {record.employees?.employee_id || "—"}
              </div>
            </div>
            <span
              className={`text-[11px] font-medium px-2 py-1 rounded-full shrink-0 ${style.bg} ${style.text}`}
            >
              {status}
            </span>
          </div>

          <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden mt-2.5">
            <div
              className="h-full rounded-full"
              style={{ width: `${pct}%`, backgroundColor: style.dot }}
            />
          </div>

          <div className="flex items-center justify-between mt-2 text-xs text-slate-500">
            <span>
              {formatTime(record.check_in_time)} –{" "}
              {record.check_out_time
                ? formatTime(record.check_out_time)
                : "in progress"}
            </span>
            <span className="font-medium text-slate-700">
              {formatMinutes(record.working_minutes)}
            </span>
          </div>

          <button
            onClick={() => onEdit?.(record)}
            className="mt-2.5 flex items-center gap-1.5 text-xs font-medium text-orange-600"
          >
            <Pencil size={12} /> Edit times
          </button>
        </div>
      </div>
    </div>
  );
}

// Lets HR fix check-in / check-out time directly on a record -- the
// main use case being a forgotten checkout (check_out_time still null,
// so working_minutes/overtime_minutes on the row are blank/"—"). Saves
// via PUT /attendance/{id} (admin_update_attendance), which recomputes
// working_minutes/overtime_minutes/status server-side from whatever
// check-in/check-out end up final, so those figures fill in correctly
// the moment this is saved -- no separate "recalculate" step needed.
function EditAttendanceModal({ record, onClose, onSaved }) {
  const { showToast } = useToast();
  const [checkOutTime, setCheckOutTime] = useState(() =>
    toLocalTimePart(record?.check_out_time),
  );
  // Check-in can be corrected here too (e.g. a manually logged check-in
  // with the wrong time). It stays read-only until HR clicks "Change".
  const [checkInTime, setCheckInTime] = useState(() =>
    toLocalTimePart(record?.check_in_time),
  );
  const [editingCheckIn, setEditingCheckIn] = useState(false);
  const [saving, setSaving] = useState(false);

  const open = !!record;

  // No date picker: this modal is always opened from one specific day's
  // attendance row, so the date is already decided -- always anchor to
  // the row's own attendance_date.
  //
  // This used to prefer the date an *existing* check_out_time was
  // already on, to "cover a shift that already crossed midnight". That
  // backfires the moment the existing check_out_time is itself wrong:
  // picking a time is re-anchored against whatever day that bad value
  // happened to land on, not the actual attendance day, so the error
  // compounds instead of getting corrected. Concretely -- check-in
  // 9:37 AM, forgotten checkout, HR opens this modal the next day and
  // saves 6:00 PM: combineDateAndTimeToServerISOString correctly
  // stores that same-day 6:00 PM (no rollover, since 6:00 PM is after
  // 9:37 AM). But if that first save had instead landed on the next
  // calendar day for any reason (e.g. an earlier mis-pick that *did*
  // roll over), reopening this modal would seed checkOutDate from that
  // already-rolled date, and a subsequent 6:00 PM pick -- still after
  // 9:37 AM relative to *that* day -- would no longer trigger a
  // rollover check against the true check-in day at all, permanently
  // locking the record a full day ahead (~32h "worked" instead of
  // ~8h23m; see the Attendance Overview bars showing 28-32h stints).
  // Anchoring to attendance_date every time makes repeated edits
  // idempotent: the rollover is always decided fresh against the real
  // check-in, never against a previous edit's possibly-wrong result.
  const checkOutDate = record?.attendance_date || "";

  // Live preview of where combineDateAndTimeToServerISOString's overnight
  // roll-over (see its comment) would land the current picker
  // selection, so the modal can surface it instead of silently filing
  // an overnight checkout under the next day with no explanation.
  const newCheckInIso = editingCheckIn
    ? combineDateAndTimeToServerISOString(checkOutDate, checkInTime)
    : record?.check_in_time;
  const previewCheckoutIso = combineDateAndTimeToServerISOString(
    checkOutDate,
    checkOutTime,
    newCheckInIso,
  );
  const rolledToNextDay =
    !!previewCheckoutIso &&
    toLocalDatePart(previewCheckoutIso) !== checkOutDate;
  const nextDayLabel = rolledToNextDay
    ? new Date(
        `${toLocalDatePart(previewCheckoutIso)}T00:00:00`,
      ).toLocaleDateString(undefined, { day: "2-digit", month: "short" })
    : "";

  // Re-seed whenever a different record is opened -- this modal stays
  // mounted (record just switches between a row and null) so the state
  // initializer above only runs once per mount, not per row clicked.
  useEffect(() => {
    if (!record) return;
    setCheckOutTime(toLocalTimePart(record.check_out_time));
    setCheckInTime(toLocalTimePart(record.check_in_time));
    setEditingCheckIn(false);
  }, [record]);

  async function handleSave() {
    // Checkout is only mandatory when HR is NOT editing the check-in --
    // someone fixing just a wrong check-in time may not have a checkout yet.
    if (!checkOutDate || (!checkOutTime && !editingCheckIn)) {
      showToast({
        title: "Pick a check-out time",
        icon: AlertTriangle,
        iconClassName: "text-orange-500 bg-orange-50",
      });
      return;
    }
    if (editingCheckIn && !checkInTime) {
      showToast({
        title: "Pick a check-in time",
        icon: AlertTriangle,
        iconClassName: "text-orange-500 bg-orange-50",
      });
      return;
    }

    // Only send the fields HR actually changed. admin_update_attendance
    // only touches keys present in the body and recomputes working
    // minutes / overtime / status from the final check-in + check-out.
    const payload = {};
    if (editingCheckIn) payload.check_in_time = newCheckInIso;
    if (checkOutTime) {
      payload.check_out_time = combineDateAndTimeToServerISOString(
        checkOutDate,
        checkOutTime,
        newCheckInIso,
      );
    }

    setSaving(true);
    try {
      await apiClient.put(`/attendance/${record.id}`, payload);
      showToast({
        title: "Attendance updated",
        message: `Working hours and overtime for ${
          record.employees?.full_name || "this employee"
        } have been recalculated.`,
        icon: CheckCircle2,
        iconClassName: "text-emerald-600 bg-emerald-50",
      });
      onSaved?.();
      onClose?.();
    } catch (err) {
      showToast({
        title: "Couldn't update attendance",
        message: err.message,
        icon: AlertTriangle,
        iconClassName: "text-orange-500 bg-orange-50",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="max-w-xl"
      title={editingCheckIn ? "Edit attendance times" : "Log a missed checkout"}
      subtitle={
        record
          ? `${record.employees?.full_name || "Employee"} — ${
              record.attendance_date || ""
            }`
          : ""
      }
      icon={
        <div className="relative w-12 h-12 rounded-full bg-[#0b1f45] flex items-center justify-center">
          <Clock size={22} className="text-white" />
          <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-orange-500 border-2 border-white flex items-center justify-center text-white text-[11px] font-bold leading-none">
            !
          </span>
        </div>
      }
      footer={
        <>
          <button
            onClick={onClose}
            disabled={saving}
            className="px-5 py-2.5 text-sm font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium text-white bg-[#0b1f45] rounded-lg hover:bg-[#13306b] disabled:opacity-50"
          >
            <Save size={15} />
            {saving ? "Saving..." : "Save changes"}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        {/* Checked-in context banner — a warm peach panel instead of the
            plain gray inline row this used to be, with the check-in
            time set off on the right by a divider, matching the mock's
            "Checked in" info card. */}
        <div className="rounded-xl bg-[#eef3ff] border border-blue-100 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="grid place-items-center w-9 h-9 rounded-full bg-[#0b1f45] text-white shrink-0">
              <LogIn size={16} />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-800">
                Checked in
              </div>
              <button
                type="button"
                onClick={() => setEditingCheckIn((v) => !v)}
                className="text-xs font-medium text-blue-700 hover:underline"
              >
                {editingCheckIn ? "Keep original" : "Change check-in time"}
              </button>
            </div>
            <div className="ml-auto pl-4 border-l border-blue-200 flex items-center gap-1.5 shrink-0">
              <Clock size={14} className="text-slate-400" />
              <div>
                <div className="text-sm font-bold text-slate-800 tabular-nums leading-tight">
                  {record?.check_in_time
                    ? formatTime(record.check_in_time)
                    : "—"}
                </div>
                <div className="text-[10px] text-slate-400">
                  {editingCheckIn ? "Current" : "Check-in time"}
                </div>
              </div>
            </div>
          </div>
          {editingCheckIn && (
            <div className="mt-3 pt-3 border-t border-blue-200">
              <InlineTimePicker
                value={checkInTime}
                onChange={setCheckInTime}
                helperText={`The selected time will be saved as the check-in time for ${checkOutDate}.`}
              />
            </div>
          )}
        </div>

        {/* Picker card — matches the mock's light slate panel with its
            own icon/heading/description instead of the picker sitting
            bare on the modal body. */}
        <div className="rounded-xl bg-slate-50/70 border border-slate-200 p-4">
          <div className="flex items-start gap-2.5 mb-3">
            <span className="grid place-items-center w-8 h-8 rounded-lg bg-[#0b1f45] text-white shrink-0">
              <AlarmClock size={16} />
            </span>
            <div>
              <div className="text-sm font-semibold text-slate-800">
                Select checkout time
              </div>
              <div className="text-xs text-slate-500">
                Choose the time when you want to log your checkout.
              </div>
            </div>
          </div>

          <InlineTimePicker
            value={checkOutTime}
            onChange={setCheckOutTime}
            helperText={
              checkOutDate
                ? `The selected time will be saved as your checkout time for ${checkOutDate}.`
                : undefined
            }
          />
        </div>

        {rolledToNextDay && (
          <p className="flex items-center gap-1.5 text-xs text-slate-500">
            <Moon size={12} className="text-slate-400 shrink-0" />
            Earlier than check-in — this will be logged as a checkout on{" "}
            {nextDayLabel}.
          </p>
        )}
      </div>
    </Modal>
  );
}

// HR / Super Admin logs a MISSED CHECK-IN. Counterpart of
// EditAttendanceModal above: that one can only fix a row that already
// exists (forgotten checkout), but an employee who never checked in has
// no row at all -- so this creates it via POST /attendance/manual. The
// backend computes late_minutes from the check-in time, and (if the
// optional checkout is also given) working hours / OT / status, the same
// way a normal check-in/checkout would.
function ManualCheckInModal({
  open,
  employees,
  defaultEmployeeId,
  dateStr,
  onClose,
  onSaved,
}) {
  const { showToast } = useToast();
  const [employeeId, setEmployeeId] = useState("");
  const [checkInTime, setCheckInTime] = useState("09:00");
  const [alsoCheckOut, setAlsoCheckOut] = useState(false);
  const [checkOutTime, setCheckOutTime] = useState("18:00");
  const [saving, setSaving] = useState(false);

  // Reset every time the modal is (re)opened.
  useEffect(() => {
    if (!open) return;
    setEmployeeId(defaultEmployeeId || "");
    setCheckInTime("09:00");
    setAlsoCheckOut(false);
    setCheckOutTime("18:00");
  }, [open, defaultEmployeeId]);

  const selected = employees.find((e) => e.id === employeeId);
  const employeeOptions = useMemo(
    () =>
      [...employees]
        .sort((a, b) => (a.full_name || "").localeCompare(b.full_name || ""))
        .map((e) => ({
          value: e.id,
          label: `${e.full_name} (${e.employee_id})`,
        })),
    [employees],
  );

  const checkInIso = combineDateAndTimeToServerISOString(dateStr, checkInTime);
  const checkOutIso = alsoCheckOut
    ? combineDateAndTimeToServerISOString(dateStr, checkOutTime, checkInIso)
    : null;
  const checkOutRolled =
    !!checkOutIso && toLocalDatePart(checkOutIso) !== dateStr;

  async function handleSave() {
    if (!employeeId) {
      showToast({
        title: "Select an employee",
        icon: AlertTriangle,
        iconClassName: "text-orange-500 bg-orange-50",
      });
      return;
    }
    if (!checkInIso || (alsoCheckOut && !checkOutIso)) {
      showToast({
        title: "Pick the time",
        icon: AlertTriangle,
        iconClassName: "text-orange-500 bg-orange-50",
      });
      return;
    }

    setSaving(true);
    try {
      await apiClient.post("/attendance/manual", {
        employee_id: employeeId,
        attendance_date: dateStr,
        check_in_time: checkInIso,
        ...(checkOutIso ? { check_out_time: checkOutIso } : {}),
      });
      showToast({
        title: "Check-in logged",
        message: `${selected?.full_name || "Employee"} is now marked present for ${dateStr}.`,
        icon: CheckCircle2,
        iconClassName: "text-emerald-600 bg-emerald-50",
      });
      onSaved?.();
      onClose?.();
    } catch (err) {
      showToast({
        title: "Couldn't log check-in",
        message: err.message,
        icon: AlertTriangle,
        iconClassName: "text-orange-500 bg-orange-50",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="max-w-xl"
      title="Log a missed check-in"
      subtitle={dateStr}
      icon={
        <div className="relative w-12 h-12 rounded-full bg-[#0b1f45] flex items-center justify-center">
          <LogIn size={22} className="text-white" />
          <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-orange-500 border-2 border-white flex items-center justify-center text-white text-[11px] font-bold leading-none">
            !
          </span>
        </div>
      }
      footer={
        <>
          <button
            onClick={onClose}
            disabled={saving}
            className="px-5 py-2.5 text-sm font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium text-white bg-[#0b1f45] rounded-lg hover:bg-[#13306b] disabled:opacity-50"
          >
            <Save size={15} />
            {saving ? "Saving..." : "Save"}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        {/* Employee card -- same card layout as the time pickers below. */}
        <div className="rounded-xl bg-slate-50/70 border border-slate-200 p-4">
          <div className="flex items-start gap-2.5 mb-3">
            <span className="grid place-items-center w-8 h-8 rounded-lg bg-[#0b1f45] text-white shrink-0">
              <Users size={16} />
            </span>
            <div>
              <div className="text-sm font-semibold text-slate-800">
                Select employee
              </div>
              <div className="text-xs text-slate-500">
                Only employees with no attendance record for {dateStr} are
                listed.
              </div>
            </div>
          </div>
          <SelectDropdown
            value={employeeId}
            onChange={setEmployeeId}
            options={employeeOptions}
            placeholder="Select an employee"
            searchable
            searchPlaceholder="Search by name or ID..."
            emptyText="No matching employee"
            disabled={employeeOptions.length === 0}
            triggerClassName="py-2.5"
          />
          {employeeOptions.length === 0 && (
            <p className="text-xs text-slate-400 mt-2">
              Everyone already has an attendance record for this day.
            </p>
          )}
        </div>

        <div className="rounded-xl bg-slate-50/70 border border-slate-200 p-4">
          <div className="flex items-start gap-2.5 mb-3">
            <span className="grid place-items-center w-8 h-8 rounded-lg bg-[#0b1f45] text-white shrink-0">
              <LogIn size={16} />
            </span>
            <div>
              <div className="text-sm font-semibold text-slate-800">
                Select check-in time
              </div>
              <div className="text-xs text-slate-500">
                Late minutes are calculated from this time.
              </div>
            </div>
          </div>
          <InlineTimePicker value={checkInTime} onChange={setCheckInTime} />
        </div>

        <div className="rounded-xl bg-slate-50/70 border border-slate-200 px-4">
          <ToggleSwitch
            checked={alsoCheckOut}
            onChange={setAlsoCheckOut}
            label="Also log the check-out time"
            description="Use this if they forgot to check out as well."
          />
        </div>

        {alsoCheckOut && (
          <div className="rounded-xl bg-slate-50/70 border border-slate-200 p-4">
            <div className="flex items-start gap-2.5 mb-3">
              <span className="grid place-items-center w-8 h-8 rounded-lg bg-[#0b1f45] text-white shrink-0">
                <AlarmClock size={16} />
              </span>
              <div className="text-sm font-semibold text-slate-800">
                Select check-out time
              </div>
            </div>
            <InlineTimePicker value={checkOutTime} onChange={setCheckOutTime} />
            {checkOutRolled && (
              <p className="flex items-center gap-1.5 text-xs text-slate-500 mt-3">
                <Moon size={12} className="text-slate-400 shrink-0" />
                Earlier than check-in — this will be logged as a check-out on
                the next day.
              </p>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

const PAGE_SIZE = 10;
const PAGE_SIZE_MOBILE = 8; // smaller batches for the mobile "Load more" button

export default function HrAttendanceOverview() {
  const [selectedDate, setSelectedDate] = useState(toLocalISODate());
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [editingRecord, setEditingRecord] = useState(null);
  // Missed check-in modal: { open, employeeId } -- employeeId preselects
  // the employee when opened from an absent row's button.
  const [manualCheckIn, setManualCheckIn] = useState({
    open: false,
    employeeId: "",
  });

  // Mobile-only UI state — desktop layout doesn't use these.
  const [mobileVisibleCount, setMobileVisibleCount] =
    useState(PAGE_SIZE_MOBILE);

  const [analytics, setAnalytics] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);

  const [records, setRecords] = useState([]);
  const [recordsLoading, setRecordsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [activeHeadcount, setActiveHeadcount] = useState(null);
  const [activeEmployees, setActiveEmployees] = useState([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [onSiteCount, setOnSiteCount] = useState(0);

  useEffect(() => {
    apiClient
      .get("/employees/?exclude_super_admin=true")
      .then((res) => {
        const list = unwrap(res) || [];
        const active = list.filter((e) => e.employment_status === "Active");
        setActiveEmployees(active);
        setActiveHeadcount(active.length);
      })
      .catch(() => {
        setActiveEmployees([]);
        setActiveHeadcount(null);
      });
  }, []);

  function loadSiteVisits() {
    apiClient
      .get("/attendance/org/site-visits")
      .then((res) => {
        const rows = unwrap(res) || [];
        setOnSiteCount(rows.filter((r) => r.live_status === "on_site").length);
      })
      .catch(() => setOnSiteCount(0));
  }

  useEffect(() => {
    loadSiteVisits();
  }, []);

  function loadDayData() {
    setAnalyticsLoading(true);
    apiClient
      .get(
        `/attendance/analytics?from_date=${selectedDate}&to_date=${selectedDate}`,
      )
      .then((res) => setAnalytics(unwrap(res)))
      .catch(() => setAnalytics(null))
      .finally(() => setAnalyticsLoading(false));

    setRecordsLoading(true);
    setLoadError(null);
    apiClient
      .get(`/attendance/?target_date=${selectedDate}&limit=200`)
      .then((res) => {
        const data = unwrap(res);
        setRecords(data?.records || []);
      })
      .catch((err) => {
        setRecords([]);
        setLoadError(err.message || "Could not load attendance records.");
      })
      .finally(() => setRecordsLoading(false));
  }

  useEffect(() => {
    loadDayData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate]);

  // Refetch the instant anyone checks in/out or starts/ends a break,
  // instead of waiting on the old 60s poll (site visits) or a manual
  // page refresh (analytics/records) — same /ws/dashboard feed the
  // dashboards already use. Only the on-site count needs to stay live
  // regardless of which day is selected; the analytics/records refetch
  // only matters while looking at today, so skip it for past days.
  useAttendanceLiveUpdates(() => {
    loadSiteVisits();
    if (selectedDate === toLocalISODate()) {
      loadDayData();
    }
  });

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return records;
    return records.filter((r) => {
      const haystack =
        `${r.employees?.full_name || ""} ${r.employees?.employee_id || ""}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [records, search]);

  // Reset to page 1 whenever the day or search filter changes so we
  // never land on an out-of-range page.
  useEffect(() => {
    setPage(1);
  }, [selectedDate, search, statusFilter]);

  // Same reset, for the mobile "Load more" batch size.
  useEffect(() => {
    setMobileVisibleCount(PAGE_SIZE_MOBILE);
  }, [selectedDate, search]);

  const mobileVisibleRecords = filteredRecords.slice(0, mobileVisibleCount);
  const mobileHasMore = mobileVisibleCount < filteredRecords.length;

  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / PAGE_SIZE));
  const pagedRecords = filteredRecords.slice(
    (page - 1) * PAGE_SIZE,
    page * PAGE_SIZE,
  );

  // Desktop timeline rows: checked-in records plus absentees (active
  // employees with no record that day), filtered by search + status chip.
  const absentEmployees = useMemo(() => {
    const seen = new Set();
    records.forEach((r) => {
      if (r.employee_id) seen.add(r.employee_id);
      if (r.employees?.id) seen.add(r.employees.id);
      if (r.employees?.employee_id) seen.add(r.employees.employee_id);
    });
    return activeEmployees.filter(
      (e) => !seen.has(e.id) && !seen.has(e.employee_id),
    );
  }, [records, activeEmployees]);

  const timelineAll = useMemo(() => {
    const q = search.trim().toLowerCase();
    const match = (e) =>
      !q ||
      `${e?.full_name || ""} ${e?.employee_id || ""}`.toLowerCase().includes(q);
    return [
      ...records
        .filter((r) => match(r.employees))
        .map((record) => ({
          kind: "rec",
          record,
          status: displayStatus(record),
        })),
      ...absentEmployees
        .filter((e) => match(e))
        .map((emp) => ({ kind: "abs", emp, status: "Absent" })),
    ];
  }, [records, absentEmployees, search]);

  const timelineCounts = useMemo(() => {
    const c = {
      all: timelineAll.length,
      Present: 0,
      Late: 0,
      "Half Day": 0,
      Absent: 0,
    };
    timelineAll.forEach((r) => {
      if (c[r.status] != null) c[r.status] += 1;
    });
    return c;
  }, [timelineAll]);

  const timelineRows = useMemo(
    () =>
      statusFilter === "all"
        ? timelineAll
        : timelineAll.filter((r) => r.status === statusFilter),
    [timelineAll, statusFilter],
  );
  const tlTotalPages = Math.max(1, Math.ceil(timelineRows.length / PAGE_SIZE));
  const tlPaged = timelineRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const isToday = selectedDate === toLocalISODate();

  const presentCount = analytics?.present_count || 0;
  const lateCount = analytics?.late_count || 0;
  const halfDayCount = analytics?.half_day_count || 0;
  // "Present" from the backend already includes late check-ins, so pull
  // the late slice back out for the donut/legend instead of double
  // counting it against the headcount below.
  const onTimePresentCount = Math.max(0, presentCount - lateCount);
  const totalMarked = analytics?.total_records || 0;
  const absentCount =
    activeHeadcount != null ? Math.max(0, activeHeadcount - totalMarked) : 0;

  // Backend average only counts finished shifts, so it's empty early in the
  // day. Fall back to averaging live elapsed time across today's records.
  const liveAvgMinutes = records.length
    ? records.reduce((sum, r) => sum + workedMinutes(r, isToday), 0) /
      records.length
    : 0;
  const avgMinutes = analytics?.average_working_minutes || liveAvgMinutes;
  const avgHours = avgMinutes ? formatMinutes(avgMinutes) : "—";
  const overtimeHours = analytics?.total_overtime_minutes
    ? formatMinutes(analytics.total_overtime_minutes)
    : "0m";

  return (
    <div>
      {/* =================== DESKTOP (timeline) =================== */}
      <div className="hidden lg:block">
        {/* Header: title on the left, ALL actions on the same line on the
            right. Search is the flexible item, so it shrinks instead of
            letting anything wrap to a new row. */}
        <div className="flex items-start justify-between gap-4 mb-6">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-slate-800 whitespace-nowrap">
              Attendance Overview
            </h1>
            <p className="text-sm text-slate-500 mt-1 truncate">
              Company-wide check-in status for the selected day.
            </p>
          </div>
          <div className="flex flex-nowrap items-center gap-2 min-w-0">
            <div className="shrink-0 border border-slate-200 rounded-lg px-3 py-1.5">
              <DatePicker
                value={selectedDate}
                max={toLocalISODate()}
                onChange={(iso) => setSelectedDate(iso)}
              />
            </div>
            <button
              onClick={() => setManualCheckIn({ open: true, employeeId: "" })}
              className="shrink-0 flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0b1f45] px-3 py-2 text-sm font-medium text-white hover:bg-[#13306b]"
            >
              <Plus size={15} />
              Log check-in
            </button>
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search by name or employee ID..."
              className="flex-1 min-w-[8rem] w-64 max-w-[16rem]"
              iconSize={14}
              inputClassName="py-2"
            />
          </div>
        </div>

        {loadError && (
          <div className="flex items-center gap-2 text-orange-600 bg-orange-50 border border-orange-100 rounded-lg px-4 py-3 text-sm mb-5">
            <AlertTriangle size={16} />
            {loadError}
          </div>
        )}

        <div className="grid grid-cols-3 gap-3 mb-4 max-w-3xl">
          {[
            {
              icon: Timer,
              label: "Avg hours worked",
              value: analyticsLoading ? "—" : avgHours,
              tone: "bg-blue-50 text-[#0b1f45]",
            },
            {
              icon: AlarmClock,
              label: "Overtime logged",
              value: analyticsLoading ? "—" : overtimeHours,
              tone: "bg-amber-50 text-amber-700",
            },
            {
              icon: MapPin,
              label: "On site now",
              value: onSiteCount,
              tone: "bg-emerald-50 text-emerald-700",
            },
          ].map(({ icon: Icon, label, value, tone }) => (
            <div
              key={label}
              className="bg-white border border-slate-200 rounded-lg px-3 py-2 flex items-center gap-2.5 min-w-0"
            >
              <div
                className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 ${tone}`}
              >
                <Icon size={14} />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500 truncate leading-tight">
                  {label}
                </div>
                <div className="text-base font-bold text-slate-800 leading-tight">
                  {value}
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { key: "all", label: "All" },
              { key: "Present", label: "Present" },
              { key: "Late", label: "Late" },
              { key: "Half Day", label: "Half day" },
              { key: "Absent", label: "Absent" },
            ].map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setStatusFilter(t.key)}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  statusFilter === t.key
                    ? "border-[#0b1f45] bg-[#0b1f45] text-white"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {t.label} ({timelineCounts[t.key] ?? 0})
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-500">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#0b1f45]" />
              On time
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#b45309]" />
              Late
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-slate-500" />
              Half day
            </span>
          </div>
        </div>

        {recordsLoading ? (
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="h-10 bg-slate-50 border-b border-slate-200" />
            {[1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="h-[84px] px-4 flex items-center gap-3 border-b border-slate-100 last:border-b-0"
              >
                <div className="w-10 h-10 rounded-full bg-slate-100 animate-pulse" />
                <div className="space-y-2 w-40">
                  <div className="h-3 bg-slate-100 rounded animate-pulse" />
                  <div className="h-2.5 w-16 bg-slate-100 rounded animate-pulse" />
                </div>
                <div className="flex-1 h-5 bg-slate-100 rounded-full animate-pulse" />
              </div>
            ))}
          </div>
        ) : timelineRows.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-400">
            No employees {search ? "matching that search" : "to show"} for this
            day.
          </div>
        ) : (
          <>
            <AttendanceTimeline
              rows={tlPaged}
              dayStr={selectedDate}
              isToday={isToday}
              onEdit={setEditingRecord}
              onLogCheckIn={(emp) =>
                setManualCheckIn({ open: true, employeeId: emp?.id || "" })
              }
            />

            {tlTotalPages > 1 && (
              <div className="flex items-center justify-between mt-4">
                <span className="text-xs text-slate-400">
                  Showing {(page - 1) * PAGE_SIZE + 1}–
                  {Math.min(page * PAGE_SIZE, timelineRows.length)} of{" "}
                  {timelineRows.length}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page === 1}
                    className="px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 text-slate-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50"
                  >
                    Prev
                  </button>
                  {Array.from({ length: tlTotalPages }, (_, i) => i + 1).map(
                    (p) => (
                      <button
                        key={p}
                        onClick={() => setPage(p)}
                        className={`w-7 h-7 text-xs font-medium rounded-lg ${
                          p === page
                            ? "bg-[#0b1f45] text-white"
                            : "border border-slate-200 text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        {p}
                      </button>
                    ),
                  )}
                  <button
                    onClick={() =>
                      setPage((p) => Math.min(tlTotalPages, p + 1))
                    }
                    disabled={page === tlTotalPages}
                    className="px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 text-slate-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      {/* ================= /DESKTOP =================== */}

      {/* ===================== MOBILE ===================== */}
      <div className="lg:hidden pb-6">
        <div className="sticky top-0 z-10 bg-[#F7F5EF] pt-1 pb-3 -mx-4 px-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-slate-800 truncate">
                Attendance Overview
              </h1>
              <p className="text-xs text-slate-500 truncate">
                Company-wide check-in status
              </p>
            </div>
            {/* Same pattern as Attendance reports: a small always-visible
                search box sits right on the title line next to the text,
                instead of a toggle button that hides/reveals it. */}
            <div className="relative shrink-0">
              <Search
                size={14}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="Search "
                className="w-full sm:w-64"
                iconSize={14}
                inputClassName="py-2"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 mt-3">
            <div className="flex-1 border border-slate-200 rounded-lg bg-white px-3 py-2">
              <DatePicker
                value={selectedDate}
                max={toLocalISODate()}
                onChange={(iso) => setSelectedDate(iso)}
                className="w-full"
              />
            </div>
            {!isToday && (
              <button
                onClick={() => setSelectedDate(toLocalISODate())}
                className="shrink-0 text-xs font-medium text-orange-600 whitespace-nowrap px-2 py-2"
              >
                Today
              </button>
            )}
            <button
              onClick={() => setManualCheckIn({ open: true, employeeId: "" })}
              className="shrink-0 flex items-center gap-1 rounded-lg bg-[#0b1f45] px-3 py-2 text-xs font-medium text-white"
            >
              <Plus size={14} />
              Log check-in
            </button>
          </div>
        </div>

        {loadError && (
          <div className="flex items-center gap-2 text-orange-600 bg-orange-50 border border-orange-100 rounded-lg px-3 py-2.5 text-xs mb-4">
            <AlertTriangle size={15} className="shrink-0" />
            {loadError}
          </div>
        )}

        <div className="flex gap-2.5 overflow-x-auto pb-1 -mx-4 px-4 mb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <StatChip
            icon={Timer}
            label="Avg hours worked"
            value={analyticsLoading ? "—" : avgHours}
          />
          <StatChip
            icon={AlarmClock}
            label="Overtime logged"
            value={analyticsLoading ? "—" : overtimeHours}
          />
          <StatChip icon={MapPin} label="On site now" value={onSiteCount} />
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-row items-center gap-4 mb-5">
          {analyticsLoading ? (
            <div className="shrink-0 w-[120px] h-[120px] rounded-full bg-slate-100 animate-pulse" />
          ) : (
            <div className="relative shrink-0 w-[120px]">
              <DonutChart
                present={onTimePresentCount}
                late={lateCount}
                halfDay={halfDayCount}
                absent={absentCount}
              />
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-lg font-bold text-slate-800">
                  {activeHeadcount ?? "—"}
                </span>
                <span className="text-[9px] text-slate-400">employees</span>
              </div>
            </div>
          )}

          <div className="flex-1 min-w-0 grid grid-cols-1 gap-1.5">
            {[
              {
                label: "Present",
                value: onTimePresentCount,
                color: "#c2410c",
              },
              { label: "Late", value: lateCount, color: "#1d4ed8" },
              { label: "Half day", value: halfDayCount, color: "#122a51" },
              { label: "Absent", value: absentCount, color: "#f5730b" },
            ].map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between text-xs bg-slate-50 rounded-lg px-2.5 py-1.5"
              >
                <span className="flex items-center gap-1.5 text-slate-600">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: row.color }}
                  />
                  {row.label}
                </span>
                <span className="font-medium text-slate-800">
                  {analyticsLoading ? "—" : row.value}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 mb-3">
          <Users size={15} className="text-orange-500" />
          <h3 className="font-semibold text-slate-800 text-sm">
            {isToday ? "Today's attendance" : "Attendance"}
            {!recordsLoading && (
              <span className="text-slate-400 font-normal">
                {" "}
                ({filteredRecords.length} of {records.length})
              </span>
            )}
          </h3>
        </div>

        {recordsLoading ? (
          <div className="space-y-2">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-20 bg-slate-100 rounded-xl animate-pulse"
              />
            ))}
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 text-center text-sm text-slate-400">
            No one has checked in {search ? "matching that search" : "yet"} for
            this day.
          </div>
        ) : (
          <>
            <div className="space-y-2">
              {mobileVisibleRecords.map((record) => (
                <AttendanceCard
                  key={record.id}
                  record={record}
                  onEdit={setEditingRecord}
                />
              ))}
            </div>

            {mobileHasMore && (
              <button
                onClick={() =>
                  setMobileVisibleCount((c) => c + PAGE_SIZE_MOBILE)
                }
                className="w-full mt-3 flex items-center justify-center gap-1.5 text-sm font-medium text-orange-600 bg-white border border-slate-200 rounded-xl py-2.5"
              >
                Load more
                <ChevronDown size={15} />
              </button>
            )}
          </>
        )}
      </div>
      {/* ==================== /MOBILE ==================== */}

      <EditAttendanceModal
        record={editingRecord}
        onClose={() => setEditingRecord(null)}
        onSaved={loadDayData}
      />

      <ManualCheckInModal
        open={manualCheckIn.open}
        employees={absentEmployees}
        defaultEmployeeId={manualCheckIn.employeeId}
        dateStr={selectedDate}
        onClose={() => setManualCheckIn({ open: false, employeeId: "" })}
        onSaved={loadDayData}
      />
    </div>
  );
}
