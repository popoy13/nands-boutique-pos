import { useState, useEffect, useRef } from "react";
import * as XLSX from "xlsx";
import { safeRows } from "../lib/safeExport";
import { validateImageFile } from "../lib/imageFile";
import type { Employee, AttendanceRecord, Transaction, SalaryConfig, SalaryRecord, Kasbon } from "../data/types";
import type { AppSettings } from "../data/settings";
import { getRoleLabel, getRoleColor, ensureRoles } from "../data/roles";
import type { RoleConfig } from "../data/roles";
import { recordAudit, bumpSessionVersion, loadSessionVersions } from "../lib/security";
import { supabase } from "../lib/supabase";
import { assetUrl } from "../lib/assets";
import Pagination from "./Pagination";
import SalaryView from "./SalaryView";
import EmptyState from "./EmptyState";

const fmt = (n: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", minimumFractionDigits: 0 }).format(n);

const BUILTIN_LABEL_ROLES: Record<string, string> = {
  Admin: "admin",
  "Manager Toko": "manager",
  Manager: "manager",
  "Manager Operasional": "manager_operasional",
  Kasir: "kasir",
  Staff: "staff",
};
const allRoleByLabel = (label: string): string | undefined => BUILTIN_LABEL_ROLES[label];

interface Props {
  employees: Employee[];
  stores: { id: string; name: string }[];
  onSave: (employees: Employee[]) => void;
  canEdit?: boolean;
  canImport?: boolean;
  canExport?: boolean;
  canAdd?: boolean;
  roles?: Record<string, RoleConfig>;
  currentUser?: Employee | null;
  attendance?: AttendanceRecord[];
  transactions?: Transaction[];
  salaryConfig?: SalaryConfig[];
  salaryRecords?: SalaryRecord[];
  kasbon?: Kasbon[];
  onSaveSalaryConfig?: (config: SalaryConfig[]) => void;
  onSaveSalaryRecords?: (records: SalaryRecord[]) => void;
  onSaveKasbon?: (kasbon: Kasbon[]) => void;
  canGaji?: boolean;
  canGajiAdd?: boolean;
  canGajiEdit?: boolean;
  canGajiDelete?: boolean;
  settings?: AppSettings;
  verifyPassword: (password: string) => Promise<void>;
}

const emptyEmployee = (): Employee => ({
  id: `e-${Date.now()}`,
  name: "",
  role: "kasir",
  storeId: "s1",
  phone: "",
  email: "",
  joinDate: new Date().toISOString().slice(0, 10),
  salary: 0,
  status: "active",
});

export default function EmployeeView({ employees, stores, onSave, canEdit = true, canImport = true, canExport = true, canAdd = true, roles, currentUser, attendance = [], transactions = [], salaryConfig = [], salaryRecords = [], kasbon = [], onSaveSalaryConfig, onSaveSalaryRecords, onSaveKasbon, canGaji = false, canGajiAdd = false, canGajiEdit = false, canGajiDelete = false, settings, verifyPassword }: Props) {
  const [tab, setTab] = useState<"daftar" | "gaji">("daftar");
  const [search, setSearch] = useState("");
  const [filterStore, setFilterStore] = useState("all");
  const [filterRole, setFilterRole] = useState("all");
  const [editing, setEditing] = useState<Employee | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => {
    if (!editing) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [editing]);
  const [isNew, setIsNew] = useState(false);
  const [toast, setToast] = useState("");
  const [toastOk, setToastOk] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [passwordVerify, setPasswordVerify] = useState(false);
  const [passwordInput, setPasswordInput] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginPasswordConfirm, setLoginPasswordConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const savingRef = useRef(false);

  const roleConfigs = ensureRoles(roles);
  const roleOptions = Object.entries(roleConfigs).filter(([role]) => currentUser?.role === "admin" || role !== "admin");
  const canManageLogin = currentUser?.role === "admin";

  const showToast = (msg: string, ok = true) => { setToastOk(ok); setToast(msg); setTimeout(() => setToast(""), 3000); };

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fileErr = validateImageFile(file);
    if (fileErr) { showToast(fileErr, false); return; }
    const reader = new FileReader();
    reader.onload = (ev) => {
      setEditing(prev => prev ? { ...prev, photo: ev.target?.result as string } : null);
      showToast("Foto berhasil diubah");
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const filtered = employees.filter(e =>
    (filterStore === "all" || e.storeId === filterStore) &&
    (filterRole === "all" || e.role === filterRole) &&
    (e.name.toLowerCase().includes(search.toLowerCase()) || (e.email ?? "").toLowerCase().includes(search.toLowerCase()))
  );

  const resetPage = () => setPage(1);
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const handleSaveEmployee = async () => {
    if (savingRef.current) return;
    if (!editing || !editing.name.trim()) return;
    const email = (editing.email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showToast("Email karyawan wajib diisi dengan format yang valid", false);
      return;
    }
    if (employees.some(employee => employee.id !== editing.id && (employee.email ?? "").trim().toLowerCase() === email)) {
      showToast("Email sudah digunakan oleh karyawan lain", false);
      return;
    }
    if (loginPassword && loginPassword.length < 8) {
      showToast("Kata sandi login minimal 8 karakter", false);
      return;
    }
    if (loginPassword && loginPassword !== loginPasswordConfirm) {
      showToast("Konfirmasi kata sandi tidak cocok", false);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const toSave: Employee = { ...editing, email };
      const originalEmployee = employees.find(employee => employee.id === toSave.id);
      const linkedEmailChanged = Boolean(
        !isNew &&
        originalEmployee?.authUserId &&
        (originalEmployee.email ?? "").trim().toLowerCase() !== email
      );
      const needsLoginUpdate = currentUser?.role === "admin" &&
        (Boolean(loginPassword) || (Boolean(toSave.authUserId) && linkedEmailChanged));

      if (needsLoginUpdate) {
        const { error } = await supabase.functions.invoke("manage-employee-login", {
          body: { employeeId: toSave.id, email, password: loginPassword || undefined },
        });
        if (error) {
          let message = error.message;
          if ("context" in error && error.context instanceof Response) {
            try {
              const details: unknown = await error.context.clone().json();
              if (details && typeof details === "object" && "error" in details && typeof details.error === "string") {
                message = details.error;
              }
            } catch {
              // Keep the Functions client message when the response is not JSON.
            }
          }
          throw new Error(message);
        }
      }

      if (isNew) {
        onSave([...employees, toSave]);
      } else {
        onSave(employees.map(e => e.id === toSave.id ? toSave : e));
      }
      // Sinkron gaji pokok dst. daftar karyawan dengan setelan tanpa hashing.
      const savedCfg = salaryConfig.find(c => c.employeeId === toSave.id);
      if (savedCfg && Math.abs(savedCfg.baseSalary - toSave.salary) >= 1) {
        onSaveSalaryConfig?.(salaryConfig.map(c => c.employeeId === toSave.id ? { ...c, baseSalary: toSave.salary } : c));
      } else if (!savedCfg && toSave.salary > 0) {
        onSaveSalaryConfig?.([...salaryConfig, { employeeId: toSave.id, baseSalary: toSave.salary, salesTarget: 0, bonus: 0 }]);
      }
      setEditing(null);
      setIsNew(false);
      setLoginPassword("");
      setLoginPasswordConfirm("");
      showToast("Data karyawan disimpan");
      recordAudit(currentUser, isNew ? "employee_create" : "employee_update",
        `${toSave.name} (${toSave.role}, toko=${toSave.storeId})`);
      if (needsLoginUpdate) {
        recordAudit(
          currentUser,
          isNew || !originalEmployee?.authUserId ? "employee_login_create" : "employee_login_update",
          `${toSave.name} (${email})`,
        );
      }
    } catch (error) {
      showToast(error instanceof Error ? `Gagal menyimpan: ${error.message}` : "Gagal menyimpan data karyawan", false);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleDelete = (id: string) => {
    const target = employees.find(e => e.id === id);
    onSave(employees.filter(e => e.id !== id));
    if (editing?.id === id) {
      setEditing(null);
      setLoginPassword("");
      setLoginPasswordConfirm("");
    }
    showToast("Karyawan dihapus");
    recordAudit(currentUser, "employee_delete", `${target?.name ?? id} (${target?.role ?? ""})`);
  };

  const confirmPasswordDelete = () => {
    if (!confirmDelete) return;
    setPasswordError("");
    setPasswordInput("");
    setPasswordVerify(true);
  };

  const submitPasswordDelete = async () => {
    if (!confirmDelete || !passwordInput) return;
    try {
      await verifyPassword(passwordInput);
      handleDelete(confirmDelete);
      setPasswordVerify(false);
      setPasswordInput("");
      setConfirmDelete(null);
    } catch (error) {
      setPasswordError(error instanceof Error ? error.message : "Verifikasi kata sandi gagal.");
      setPasswordInput("");
    }
  };

  const handleToggleStatus = (id: string) => {
    const target = employees.find(e => e.id === id);
    const nextStatus = target?.status === "active" ? "inactive" : "active";
    onSave(employees.map(e => e.id === id ? { ...e, status: nextStatus } : e));
    recordAudit(currentUser, "employee_status", `${target?.name ?? id} -> ${nextStatus}`);
  };

  const revokeSessions = async (emp: Employee) => {
    try {
      const before = await loadSessionVersions();
      await bumpSessionVersion(emp.id, before);
      showToast(`Sesi "${emp.name}" dicabut dari semua perangkat`);
      recordAudit(currentUser, "session_revoked_by_admin", emp.name);
    } catch {
      showToast("Gagal mencabut sesi. Periksa koneksi.", false);
    }
  };

  // Export Excel
  const handleExport = () => {
    const rows = employees.map(e => ({
      "ID": e.id,
      "Nama": e.name,
      "Jabatan": getRoleLabel(e.role, roles),
      "Toko": stores.find(s => s.id === e.storeId)?.name ?? e.storeId,
      "No. HP": e.phone,
      "Email": e.email,
      "Tanggal Bergabung": e.joinDate,
      "Gaji": e.salary,
      "Status": e.status === "active" ? "Aktif" : "Tidak Aktif",
    }));
    const ws = XLSX.utils.json_to_sheet(safeRows(rows));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Karyawan");
    XLSX.writeFile(wb, `nands-boutique-karyawan-${new Date().toISOString().slice(0, 10)}.xlsx`);
    showToast("File Excel berhasil diunduh");
  };

  // Import Excel
  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const data = new Uint8Array(ev.target?.result as ArrayBuffer);
        const wb = XLSX.read(data, { type: "array" });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(ws) as any[];

        const imported: Employee[] = rows.map((row: any): Employee => {
          const storeMatch = stores.find(s => s.name === row["Toko"]);
          const jabatan = String(row["Jabatan"] ?? "").trim();
          const labelToKey = new Map(roleOptions.map(([k, c]) => [c.label, k]));
          const importedRole = labelToKey.get(jabatan) ?? allRoleByLabel(jabatan) ?? "staff";
          const roleKey = importedRole;
          const rawName = String(row["Nama"] ?? "").trim().slice(0, 80);
          const rawEmail = String(row["Email"] ?? "").trim().slice(0, 120);
          const rawPhone = String(row["No. HP"] ?? "").trim().slice(0, 25);
          const rawId = String(row["ID"] ?? "").replace(/[^\w.-]/g, "").slice(0, 64);
          const rawJoin = String(row["Tanggal Bergabung"] ?? "").trim().slice(0, 10);
          const salary = Math.min(Math.max(Number(row["Gaji"]) || 0, 0), 1000000000000);
          return {
            id: rawId || `e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            name: rawName,
            role: roleKey,
            storeId: storeMatch?.id ?? "s1",
            phone: /^[+\d][\d\s()-]{5,}$/.test(rawPhone) ? rawPhone : "",
            email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail.toLowerCase() : "",
            joinDate: /^\d{4}-\d{2}-\d{2}$/.test(rawJoin) ? rawJoin : "",
            salary,
            status: row["Status"] === "Aktif" ? "active" : "inactive",
          };
        }).filter(imp => imp.name.length > 0);

        const merged = [...employees];
        let importedCount = 0;
        for (const imp of imported) {
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(imp.email)) continue;
          if (imp.role === "admin" && currentUser?.role !== "admin") continue;
          const idx = merged.findIndex(e => e.id === imp.id);
          const existing = idx >= 0 ? merged[idx] : null;
          if (existing?.authUserId && existing.email.toLowerCase() !== imp.email.toLowerCase()) continue;
          if (merged.some(e => e.id !== imp.id && e.email.trim().toLowerCase() === imp.email.toLowerCase())) continue;
          if (existing) merged[idx] = { ...existing, ...imp, authUserId: existing.authUserId };
          else merged.push(imp);
          importedCount++;
        }
        onSave(merged);
        showToast(`${importedCount} karyawan berhasil diimpor${importedCount < imported.length ? `; ${imported.length - importedCount} dilewati karena email tidak valid/duplikat` : ""}`, importedCount > 0);
      } catch {
        showToast("Gagal membaca file Excel");
      }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = "";
  };

  const activeCount = employees.filter(e => e.status === "active").length;

  const editBody = editing && (canEdit || canAdd) ? (
    <>
      <div className="px-5 py-4 border-b flex items-center justify-between shrink-0" style={{ borderColor: "var(--border)" }}>
        <div style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 700, fontSize: 14 }}>{isNew ? "Tambah Karyawan" : "Edit Karyawan"}</div>
        <button onClick={() => { setEditing(null); setLoginPassword(""); setLoginPasswordConfirm(""); }} className="w-7 h-7 rounded-full flex items-center justify-center" style={{ background: "var(--muted)" }}>
          <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
        </button>
      </div>

      <div className="lg:flex-1 lg:overflow-y-auto px-5 py-4">
        <div className="flex flex-col gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1.5" style={{ color: "var(--muted-foreground)" }}>Foto Karyawan</label>
            <input ref={photoRef} type="file" accept="image/*" className="hidden" onChange={handlePhotoChange} />
            <div className="flex items-center gap-3">
              <div className="w-16 h-16 rounded-2xl overflow-hidden flex items-center justify-center text-xl font-bold text-white shrink-0" style={{ background: "var(--foreground)" }}>
                {editing.photo
                  ? <img src={assetUrl(editing.photo)} alt="Foto" className="w-full h-full object-cover" />
                  : <span>{editing.name.charAt(0) || "?"}</span>}
              </div>
              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={() => photoRef.current?.click()}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold transition-all"
                  style={{ background: "var(--secondary)", border: "1px solid var(--border)" }}>
                  {editing.photo ? "Ganti Foto" : "Unggah Foto"}
                </button>
                {editing.photo && (
                  <button
                    type="button"
                    onClick={() => setEditing(prev => prev ? { ...prev, photo: undefined } : null)}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold"
                    style={{ background: "#fef2f2", color: "#ef4444" }}>
                    Hapus Foto
                  </button>
                )}
              </div>
            </div>
          </div>
          {[
            { label: "Nama Lengkap", key: "name", type: "text" },
            { label: "No. HP", key: "phone", type: "text" },
            { label: canManageLogin ? "Email / email login" : "Email", key: "email", type: "email" },
            { label: "Tanggal Bergabung", key: "joinDate", type: "date" },
            { label: "Gaji (Rp)", key: "salary", type: "number" },
          ].map(field => (
            <div key={field.key}>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: "var(--muted-foreground)" }}>{field.label}</label>
              <input
                type={field.type}
                value={(editing as any)[field.key]}
                disabled={field.key === "email" && Boolean(editing.authUserId) && !canManageLogin}
                onChange={e => setEditing(prev => prev ? { ...prev, [field.key]: field.type === "number" ? Number(e.target.value) : e.target.value } : null)}
                className="w-full px-3 py-2.5 rounded-xl text-sm outline-none"
                style={{ background: "var(--background)", border: "1.5px solid var(--border)", opacity: field.key === "email" && editing.authUserId && !canManageLogin ? 0.6 : 1 }}
              />
              {field.key === "email" && (
                <div className="text-[11px] mt-1" style={{ color: "var(--muted-foreground)" }}>
                  {editing.authUserId
                    ? canManageLogin
                      ? "Email login akun tertaut dapat diubah oleh admin."
                      : "Email login akun tertaut hanya dapat diubah oleh admin."
                    : canManageLogin
                      ? "Admin dapat membuat akun login dengan mengisi kata sandi di bawah."
                      : "Email ini hanya untuk data karyawan; pembuatan akun login dilakukan admin."}
                </div>
              )}
            </div>
          ))}

          {canManageLogin && (
            <div className="p-3 rounded-xl flex flex-col gap-2" style={{ background: "var(--secondary)", border: "1px solid var(--border)" }}>
              <div className="text-xs font-semibold">Akun login</div>
              <div className="text-[11px]" style={{ color: "var(--muted-foreground)" }}>
                {editing.authUserId
                  ? "Kata sandi lama tidak ditampilkan. Kosongkan untuk mempertahankan kata sandi saat ini."
                  : "Isi kata sandi untuk membuat akun login; kosongkan bila akun akan dibuat nanti."}
              </div>
              <input
                type="password"
                autoComplete="new-password"
                value={loginPassword}
                onChange={e => setLoginPassword(e.target.value)}
                placeholder={editing.authUserId ? "Kata sandi baru (opsional)" : "Kata sandi awal (opsional)"}
                className="w-full px-3 py-2.5 rounded-xl text-sm outline-none"
                style={{ background: "var(--background)", border: "1.5px solid var(--border)" }}
              />
              {loginPassword && (
                <input
                  type="password"
                  autoComplete="new-password"
                  value={loginPasswordConfirm}
                  onChange={e => setLoginPasswordConfirm(e.target.value)}
                  placeholder="Ulangi kata sandi baru"
                  className="w-full px-3 py-2.5 rounded-xl text-sm outline-none"
                  style={{ background: "var(--background)", border: "1.5px solid var(--border)" }}
                />
              )}
              {loginPassword && loginPassword.length < 8 && (
                <div className="text-[11px]" style={{ color: "#b91c1c" }}>Minimal 8 karakter.</div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold mb-1.5" style={{ color: "var(--muted-foreground)" }}>Jabatan</label>
            <select
              value={editing.role}
              onChange={e => setEditing(prev => prev ? { ...prev, role: e.target.value } : null)}
              className="w-full px-3 py-2.5 rounded-xl text-sm outline-none"
              style={{ background: "var(--background)", border: "1.5px solid var(--border)" }}
            >
              {roleOptions.map(([key, cfg]) => <option key={key} value={key}>{cfg.label}</option>)}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5" style={{ color: "var(--muted-foreground)" }}>Toko</label>
            <select
              value={editing.storeId}
              onChange={e => setEditing(prev => prev ? { ...prev, storeId: e.target.value } : null)}
              className="w-full px-3 py-2.5 rounded-xl text-sm outline-none"
              style={{ background: "var(--background)", border: "1.5px solid var(--border)" }}
            >
              {stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5" style={{ color: "var(--muted-foreground)" }}>Status</label>
            <div className="flex gap-2">
              {(["active", "inactive"] as const).map(s => (
                <button key={s} onClick={() => setEditing(prev => prev ? { ...prev, status: s } : null)}
                  className="flex-1 py-2 rounded-xl text-xs font-semibold transition-all"
                  style={{
                    background: editing.status === s ? "var(--foreground)" : "var(--background)",
                    color: editing.status === s ? "white" : "var(--muted-foreground)",
                    border: `1px solid ${editing.status === s ? "var(--foreground)" : "var(--border)"}`,
                  }}>
                  {s === "active" ? "Aktif" : "Tidak Aktif"}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="px-5 py-4 border-t shrink-0" style={{ borderColor: "var(--border)" }}>
        <button
          onClick={handleSaveEmployee}
          disabled={!editing.name.trim() || saving}
          className="w-full py-3 rounded-xl text-sm font-semibold transition-all"
          style={{
            background: editing.name.trim() && !saving ? "var(--foreground)" : "var(--muted)",
            color: editing.name.trim() && !saving ? "white" : "var(--muted-foreground)",
          }}
        >
          {saving ? "Menyimpan..." : "Simpan Karyawan"}
        </button>
      </div>
    </>
  ) : null;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {canGaji && (
        <div className="shrink-0 px-4 sm:px-6 py-3 border-b flex gap-1.5 flex-wrap items-center" style={{ borderColor: "var(--border)", background: "var(--background)" }}>
          <div className="inline-flex p-0.5 rounded-xl gap-0.5" style={{ background: "var(--muted)" }}>
            <button onClick={() => setTab("daftar")}
              className="px-4 py-2 rounded-lg text-xs font-semibold transition-all"
              style={{ background: tab === "daftar" ? "var(--accent)" : "transparent", color: tab === "daftar" ? "white" : "var(--muted-foreground)" }}>
              Daftar Karyawan
            </button>
            <button onClick={() => setTab("gaji")}
              className="px-4 py-2 rounded-lg text-xs font-semibold transition-all"
              style={{ background: tab === "gaji" ? "var(--accent)" : "transparent", color: tab === "gaji" ? "white" : "var(--muted-foreground)" }}>
              Gaji Karyawan
            </button>
          </div>
        </div>
      )}
      {tab === "gaji" && canGaji ? (
        <div className="flex-1 min-h-0">
          <SalaryView
            employees={employees}
            stores={stores}
            attendance={attendance}
            transactions={transactions}
            salaryConfig={salaryConfig}
            salaryRecords={salaryRecords}
            kasbon={kasbon}
            onSaveConfig={onSaveSalaryConfig ?? (() => {})}
            onSaveRecords={onSaveSalaryRecords ?? (() => {})}
            onSaveKasbon={onSaveKasbon ?? (() => {})}
            onSyncBaseSalary={(id, base) => {
              const emp = employees.find(e => e.id === id);
              if (!emp || Math.abs((emp.salary ?? 0) - base) < 1) return;
              onSave(employees.map(e => e.id === id ? { ...e, salary: base } : e));
            }}
            canAdd={canGajiAdd}
            canEdit={canGajiEdit}
            canDelete={canGajiDelete}
            settings={settings}
          />
        </div>
      ) : (
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 px-4 py-3 rounded-xl text-sm font-medium text-white shadow-lg" style={{ background: toastOk ? "#16a34a" : "#ef4444" }}>
          {toast}
        </div>
      )}

      {confirmDelete && !passwordVerify && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto" style={{ background: "rgba(0,0,0,0.5)" }}>
          <div className="w-80 max-w-[90vw] rounded-2xl p-6 my-auto" style={{ background: "var(--card)" }}>
            <div style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 700 }} className="mb-2">Hapus Karyawan?</div>
            <div className="text-sm mb-5" style={{ color: "var(--muted-foreground)" }}>Masukkan kata sandi akun untuk melanjutkan.</div>
            <div className="flex gap-2">
              <button onClick={() => setConfirmDelete(null)} className="flex-1 py-2.5 rounded-xl text-sm font-semibold" style={{ background: "var(--background)", border: "1px solid var(--border)" }}>Tidak</button>
              <button onClick={confirmPasswordDelete} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white" style={{ background: "#ef4444" }}>Ya</button>
            </div>
          </div>
        </div>
      )}

      {passwordVerify && confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto" style={{ background: "rgba(0,0,0,0.5)" }}>
          <div className="w-80 max-w-[90vw] rounded-2xl p-6 my-auto" style={{ background: "var(--card)" }}>
            <div style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 700 }} className="mb-2">Konfirmasi Kata Sandi</div>
            <div className="text-sm mb-4" style={{ color: "var(--muted-foreground)" }}>Masukkan kata sandi akun untuk menghapus karyawan ini.</div>
            {passwordError && <div className="text-sm mb-3 px-3 py-2 rounded-lg" style={{ background: "#fef2f2", color: "#ef4444" }}>{passwordError}</div>}
            <input
              type="password"
              value={passwordInput}
              onChange={e => { setPasswordInput(e.target.value); setPasswordError(""); }}
              onKeyDown={e => { if (e.key === "Enter" && passwordInput) void submitPasswordDelete(); }}
              autoFocus
              className="w-full px-3 py-3 rounded-xl mb-4 outline-none"
              style={{ background: "var(--background)", border: "1.5px solid var(--border)" }}
            />
            <div className="flex gap-2">
              <button onClick={() => { setPasswordVerify(false); setPasswordInput(""); setPasswordError(""); }} className="flex-1 py-2.5 rounded-xl text-sm font-semibold" style={{ background: "var(--background)", border: "1px solid var(--border)" }}>Batal</button>
              <button onClick={() => void submitPasswordDelete()} disabled={!passwordInput} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white" style={{ background: passwordInput ? "#ef4444" : "#d1d5db" }}>Hapus</button>
            </div>
          </div>
        </div>
      )}

      {/* List */}
      <div className="flex flex-col min-w-0 lg:flex-1 lg:overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b shrink-0" style={{ borderColor: "var(--border)", background: "var(--background)" }}>
          <div className="flex items-center justify-between mb-3 flex-wrap gap-3">
            <div>
              <div style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 700, fontSize: 18 }}>Manajemen Karyawan</div>
              <div className="text-xs mt-0.5" style={{ color: "var(--muted-foreground)" }}>{activeCount} aktif · {employees.length - activeCount} tidak aktif</div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <input ref={importRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImport} />
              {canImport && (
                <button onClick={() => importRef.current?.click()}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold"
                  style={{ background: "var(--card)", border: "1px solid var(--border)" }}>
                  <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                  Import
                </button>
              )}
              {canExport && (
                <button onClick={handleExport}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold"
                  style={{ background: "var(--card)", border: "1px solid var(--border)" }}>
                  <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="#16a34a" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                  Export Excel
                </button>
              )}
              {canAdd && (
                <button
                  onClick={() => { setEditing(emptyEmployee()); setIsNew(true); setPasswordVerify(false); setPasswordInput(""); setLoginPassword(""); setLoginPasswordConfirm(""); }}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-white transition-all"
                  style={{ background: "var(--accent)", boxShadow: "0 4px 12px rgba(124,58,237,0.25)" }}>
                  <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
                  Tambah
                </button>
              )}
            </div>
          </div>

          <div className="flex gap-2 flex-wrap">
            <div className="relative" style={{ minWidth: 180 }}>
              <svg className="absolute left-3 top-1/2 -translate-y-1/2" width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="#9ca3af" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
              <input type="text" placeholder="Cari nama atau email..." value={search} onChange={e => { setSearch(e.target.value); resetPage(); }}
                className="w-full pl-8 pr-3 py-2 rounded-xl text-xs outline-none" style={{ background: "var(--card)", border: "1px solid var(--border)" }} />
            </div>
            <select value={filterStore} onChange={e => { setFilterStore(e.target.value); resetPage(); }}
              className="text-xs rounded-xl px-3 py-2 outline-none" style={{ background: "var(--card)", border: "1px solid var(--border)" }}>
              <option value="all">Semua Toko</option>
              {stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <select value={filterRole} onChange={e => { setFilterRole(e.target.value); resetPage(); }}
              className="text-xs rounded-xl px-3 py-2 outline-none" style={{ background: "var(--card)", border: "1px solid var(--border)" }}>
              <option value="all">Semua Jabatan</option>
              {roleOptions.map(([key, cfg]) => <option key={key} value={key}>{cfg.label}</option>)}
            </select>
          </div>
        </div>

        <div className="lg:flex-1 lg:overflow-y-auto px-4 sm:px-6 py-4">
          {filtered.length === 0 ? (
            <EmptyState icon="👥" title="Tidak ada karyawan ditemukan" hint="Coba ubah kata kunci pencarian atau role filter." />
          ) : (
            <div className="flex flex-col gap-2">
              {pageItems.map(emp => (
                <div
                  key={emp.id}
                  className="p-4 rounded-xl flex items-center gap-4 transition-all"
                  style={{
                    background: editing?.id === emp.id ? "rgba(124,58,237,0.04)" : "var(--card)",
                    border: `1.5px solid ${editing?.id === emp.id ? "var(--accent)" : "var(--border)"}`,
                    opacity: emp.status === "inactive" ? 0.6 : 1,
                  }}
                >
                  {/* Avatar */}
                  {emp.photo ? (
                    <img src={assetUrl(emp.photo)} alt={emp.name}
                      className="w-10 h-10 rounded-full object-cover shrink-0"
                      style={{ filter: emp.status === "inactive" ? "grayscale(1)" : "none" }} />
                  ) : (
                    <div className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold text-white shrink-0" style={{ background: emp.status === "inactive" ? "#9ca3af" : "var(--foreground)" }}>
                      {emp.name.charAt(0)}
                    </div>
                  )}

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                      <span className="text-sm font-semibold">{emp.name}</span>
                      <span className="text-xs px-2 py-0.5 rounded-full font-medium" style={{ background: `${getRoleColor(emp.role, roles)}18`, color: getRoleColor(emp.role, roles) }}>{getRoleLabel(emp.role, roles)}</span>
                      {emp.status === "inactive" && <span className="text-xs px-2 py-0.5 rounded-full font-medium" style={{ background: "#f3f4f6", color: "#6b7280" }}>Non-aktif</span>}
                    </div>
                    <div className="text-xs" style={{ color: "var(--muted-foreground)" }}>
                      {stores.find(s => s.id === emp.storeId)?.name ?? emp.storeId}
                    </div>
                    <div className="text-xs mt-0.5" style={{ color: "var(--muted-foreground)" }}>
                      {emp.phone} · {emp.email}
                    </div>
                  </div>

                  {/* Salary */}
                  <div className="text-right shrink-0 hidden sm:block">
                    <div className="font-mono text-xs font-bold" style={{ fontFamily: "'JetBrains Mono', monospace" }}>{fmt(salaryConfig.find(c => c.employeeId === emp.id)?.baseSalary ?? emp.salary)}</div>
                    <div className="text-xs" style={{ color: "var(--muted-foreground)" }}>per bulan</div>
                  </div>

                  {/* Actions */}
                  {canEdit && (currentUser?.role === "admin" || emp.role !== "admin") && <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => handleToggleStatus(emp.id)}
                      className="w-8 h-8 rounded-lg flex items-center justify-center transition-all"
                      style={{ background: emp.status === "active" ? "#f0fdf4" : "#f3f4f6" }}
                      title={emp.status === "active" ? "Nonaktifkan" : "Aktifkan"}
                    >
                      <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke={emp.status === "active" ? "#16a34a" : "#9ca3af"} strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                    </button>
                    <button
                      onClick={() => { setEditing({ ...emp }); setIsNew(false); setPasswordVerify(false); setPasswordInput(""); setLoginPassword(""); setLoginPasswordConfirm(""); }}
                      className="w-8 h-8 rounded-lg flex items-center justify-center transition-all"
                      style={{ background: "var(--secondary)" }}
                    >
                      <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                    </button>
                    <button
                      onClick={() => setConfirmDelete(emp.id)}
                      className="w-8 h-8 rounded-lg flex items-center justify-center transition-all"
                      style={{ background: "#fef2f2" }}
                    >
                      <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="#ef4444" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                    </button>
                    {currentUser?.role === "admin" && (
                      <button
                        onClick={() => void revokeSessions(emp)}
                        className="w-8 h-8 rounded-lg flex items-center justify-center transition-all"
                        style={{ background: "#fffbeb" }}
                        title="Cabut semua sesi di perangkat lain"
                      >
                        <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="#d97706" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M16 16l2 2m0 0l-2-2m2 2l-2-2m-3.5-1.5L3 9l18-6-6 18-3-7.5z" /></svg>
                      </button>
                    )}
                  </div>}
                </div>
              ))}
            </div>
          )}
        </div>

        <Pagination
          total={filtered.length}
          page={safePage}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          rowLabel="karyawan"
        />
      </div>

      {/* Edit Panel - desktop */}
      {editBody && (
        <div className="hidden lg:flex shrink-0 flex-col overflow-hidden w-[340px]" style={{ background: "var(--card)", borderLeft: "1px solid var(--border)" }}>
          <div className="flex flex-col h-full overflow-y-auto">{editBody}</div>
        </div>
      )}

      {/* Edit Panel - mobile */}
      {editBody && (
        <div className="fixed inset-0 z-40 lg:hidden" onClick={() => { setEditing(null); setLoginPassword(""); setLoginPasswordConfirm(""); }} style={{ background: "rgba(0,0,0,0.5)" }}>
          <div className="absolute bottom-0 left-0 right-0 rounded-t-3xl overflow-hidden flex flex-col" style={{ background: "var(--card)", boxShadow: "0 -8px 30px rgba(0,0,0,0.18)" }} onClick={e => e.stopPropagation()}>
            <div className="w-10 h-1 rounded-full mx-auto mt-2.5 shrink-0" style={{ background: "var(--border)" }} />
            <div className="flex flex-col max-h-[88vh] overflow-y-auto">{editBody}</div>
          </div>
        </div>
      )}
      </div>
      )}
    </div>
  );
}
