import { Pencil, X } from "lucide-react";
import { useEffect, useState } from "react";
import SearchInput from "../../../components/common/SearchInput";
import { useModalBackClose } from "../../../components/common/usemodalbackclose";
import { otCalculatorService } from "./otCalculatorService";

// "Manage OT staff": pick an employee and switch OT on (or off).
// Switching it on gives them the Resume button after check-out, and their
// OT is counted after their shift end time.
export default function OtStaffModal({ open, onClose, onChanged }) {
  const [staff, setStaff] = useState([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);
  useModalBackClose(open, onClose);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setError(null);
    setLoading(true);
    otCalculatorService
      .getStaff()
      .then((res) => setStaff(res?.data?.staff || []))
      .catch((err) => setError(err?.message || "Could not load staff."))
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const list = q
    ? staff.filter(
        (e) =>
          (e.full_name || "").toLowerCase().includes(q) ||
          String(e.employee_code || "")
            .toLowerCase()
            .includes(q),
      )
    : staff;

  async function toggle(emp) {
    const next = !emp.ot_eligible;
    setBusyId(emp.employee_id);
    setError(null);
    try {
      await otCalculatorService.setStaffOt(emp.employee_id, next);
      setStaff((prev) =>
        prev.map((e) =>
          e.employee_id === emp.employee_id ? { ...e, ot_eligible: next } : e,
        ),
      );
      onChanged?.();
    } catch (err) {
      setError(err?.message || "Could not update OT.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Manage OT staff"
        className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
          <div className="flex items-center gap-2 font-semibold text-slate-800">
            <Pencil size={16} className="text-orange-500" />
            Manage OT staff
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-slate-400 hover:text-slate-600"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-3 border-b border-slate-100 space-y-2">
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="Search employee..."
          />
          <p className="text-[11px] text-slate-400">
            Enable OT to give the Resume button after check-out. OT counts after
            the employee&apos;s shift end time.
          </p>
        </div>

        {error && (
          <div className="mx-3 mt-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {loading ? (
            <div className="py-10 text-center text-sm text-slate-400">
              Loading...
            </div>
          ) : list.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400">
              No employees found.
            </div>
          ) : (
            list.map((emp) => (
              <div
                key={emp.employee_id}
                className="flex items-center gap-3 px-2.5 py-2 rounded-lg hover:bg-slate-50"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-slate-700 truncate">
                    {emp.full_name}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {emp.employee_code}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyId === emp.employee_id}
                  onClick={() => toggle(emp)}
                  className={`shrink-0 h-8 px-3 rounded-lg text-xs font-semibold disabled:opacity-50 ${
                    emp.ot_eligible
                      ? "bg-green-50 text-green-700 border border-green-200 hover:bg-red-50 hover:text-red-700 hover:border-red-200"
                      : "bg-orange-500 text-white hover:bg-orange-600"
                  }`}
                  title={emp.ot_eligible ? "Click to turn OT off" : ""}
                >
                  {busyId === emp.employee_id
                    ? "..."
                    : emp.ot_eligible
                      ? "OT on"
                      : "Enable OT"}
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
