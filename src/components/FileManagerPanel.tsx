import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Folder,
  FileCode2,
  FolderPlus,
  FilePlus,
  Upload,
  Download,
  Trash2,
  Edit3,
  Copy,
  Archive,
  PackageOpen,
  Search,
  ArrowUp,
  Lock,
} from 'lucide-react';
import { apiRequest, downloadWithAuth } from '../api/client';
import type { HostingAccount } from '../types';
import { type Locale, t } from '../i18n/translations';

interface FileEntry {
  name: string;
  path: string;
  type: 'directory' | 'file';
  size: number;
  permissions: string;
  modifiedAt: string;
}

export function FileManagerPanel({
  accounts,
  lang = 'th',
  storageAvailable = true,
  onNotify,
}: {
  accounts: HostingAccount[];
  lang?: Locale;
  storageAvailable?: boolean;
  onNotify: (type: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [selectedAccountId, setSelectedAccountId] = useState<number>(accounts[0]?.id ?? 0);
  const [currentPath, setCurrentPath] = useState('');
  const [search, setSearch] = useState('');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);

  // Modals / Inline Editor state
  const [editingFile, setEditingFile] = useState<{ path: string; content: string } | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFileName, setNewFileName] = useState('');
  const [chmodTarget, setChmodTarget] = useState<{ path: string; mode: string } | null>(null);
  const [renameTarget, setRenameTarget] = useState<{ from: string; to: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FileEntry | null>(null);
  const [binaryPreviewTarget, setBinaryPreviewTarget] = useState<{ path: string; name: string; size: number; reason: string } | null>(null);

  useEffect(() => {
    if (!selectedAccountId && accounts[0]) {
      setSelectedAccountId(accounts[0].id);
    }
  }, [accounts, selectedAccountId]);

  async function loadDir(pathToLoad = currentPath, searchQuery = search) {
    if (!selectedAccountId || !storageAvailable) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ path: pathToLoad, search: searchQuery }).toString();
      const res = await apiRequest<{ type: string; entries: FileEntry[] }>(
        `/portal/files/${selectedAccountId}?${qs}`
      );
      setEntries(res.entries || []);
    } catch (err) {
      onNotify('error', t(lang, 'โหลดโฟลเดอร์ไม่สำเร็จ', 'Failed to load directory'), err instanceof Error ? err.message : 'Error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (selectedAccountId) loadDir(currentPath, search);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAccountId, currentPath, storageAvailable]);

  if (accounts.length === 0) {
    return (
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-500">
        {t(lang, 'กรุณาสร้างบัญชีโฮสติ้งก่อน เพื่อเข้าใช้งาน File Manager แบบแยกส่วน', 'Create a hosting account first to access your isolated File Manager.')}
      </div>
    );
  }

  if (!storageAvailable) {
    return (
      <div role="status" className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-8 text-center">
        <Lock className="mx-auto mb-3 h-7 w-7 text-amber-400" />
        <h3 className="mb-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
          {t(lang, 'File Manager ยังไม่พร้อมใช้งาน', 'File Manager is unavailable')}
        </h3>
        <p className="mx-auto max-w-xl text-xs leading-6 text-slate-600 dark:text-slate-300">
          {t(lang, 'Object Storage ยังไม่ได้เชื่อมต่อ จึงปิดการอ่านและแก้ไขไฟล์ชั่วคราว เพื่อป้องกันการแสดงข้อผิดพลาดหรือการบันทึกที่ไม่สำเร็จ กรุณาตั้งค่า Storage ก่อนใช้งาน', 'Object Storage is not connected. File browsing and editing are temporarily disabled to avoid failed operations. Configure Storage before using the File Manager.')}
        </p>
      </div>
    );
  }

  async function openFile(entry: FileEntry) {
    if (entry.type === 'directory') {
      setCurrentPath(entry.path);
      return;
    }
    try {
      const res = await apiRequest<{
        path: string;
        name: string;
        size: number;
        content: string;
        isBinary?: boolean;
        previewBlockedReason?: string;
      }>(`/portal/files/${selectedAccountId}?path=${encodeURIComponent(entry.path)}`);
      if (res.isBinary || res.previewBlockedReason) {
        setBinaryPreviewTarget({
          path: res.path,
          name: res.name || entry.name,
          size: res.size || entry.size,
          reason: res.previewBlockedReason || t(lang, 'ไฟล์ไบนารีไม่สามารถเปิดแก้ไขเป็นข้อความได้', 'Binary file cannot be edited in text viewer.'),
        });
        return;
      }
      setEditingFile({ path: res.path, content: res.content });
    } catch (err) {
      onNotify(
        'error',
        t(lang, 'ไม่สามารถเปิดไฟล์ได้', 'Cannot open file'),
        err instanceof Error ? err.message : t(lang, 'ไฟล์ไบนารีหรืออ่านไม่ได้', 'Binary or unreadable file')
      );
    }
  }

  async function handleSaveEditor(e: FormEvent) {
    e.preventDefault();
    if (!editingFile) return;
    try {
      await apiRequest(`/portal/files/${selectedAccountId}/save`, {
        method: 'POST',
        body: JSON.stringify({ filePath: editingFile.path, content: editingFile.content }),
      });
      onNotify('success', t(lang, 'บันทึกไฟล์สำเร็จ', 'File saved'), editingFile.path);
      setEditingFile(null);
      loadDir();
    } catch (err) {
      onNotify('error', t(lang, 'บันทึกไม่สำเร็จ', 'Save failed'), err instanceof Error ? err.message : 'Error');
    }
  }

  async function handleCreateFolder(e: FormEvent) {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      await apiRequest(`/portal/files/${selectedAccountId}/mkdir`, {
        method: 'POST',
        body: JSON.stringify({ parentPath: currentPath, folderName: newFolderName.trim() }),
      });
      setNewFolderName('');
      onNotify('success', t(lang, 'สร้างโฟลเดอร์สำเร็จ', 'Folder created'));
      loadDir();
    } catch (err) {
      onNotify('error', t(lang, 'สร้างโฟลเดอร์ไม่สำเร็จ', 'Folder creation failed'), err instanceof Error ? err.message : 'Error');
    }
  }

  async function handleCreateFile(e: FormEvent) {
    e.preventDefault();
    if (!newFileName.trim()) return;
    const rel = currentPath ? `${currentPath}/${newFileName.trim()}` : newFileName.trim();
    try {
      await apiRequest(`/portal/files/${selectedAccountId}/save`, {
        method: 'POST',
        body: JSON.stringify({ filePath: rel, content: `<!-- ${newFileName.trim()} -->\n` }),
      });
      setNewFileName('');
      onNotify('success', t(lang, 'สร้างไฟล์สำเร็จ', 'File created'), rel);
      loadDir();
    } catch (err) {
      onNotify('error', t(lang, 'สร้างไฟล์ไม่สำเร็จ', 'File creation failed'), err instanceof Error ? err.message : 'Error');
    }
  }

  async function handleUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : '';
      try {
        await apiRequest(`/portal/files/${selectedAccountId}/upload`, {
          method: 'POST',
          body: JSON.stringify({ parentPath: currentPath, filename: file.name, base64Content: base64 }),
        });
        onNotify('success', t(lang, 'อัปโหลดสำเร็จ', 'Uploaded'), `${file.name} (${file.size} bytes)`);
        loadDir();
      } catch (err) {
        onNotify('error', t(lang, 'อัปโหลดถูกปฏิเสธ', 'Upload rejected'), err instanceof Error ? err.message : 'Error');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  async function handleDelete(entry: FileEntry) {
    try {
      await apiRequest(`/portal/files/${selectedAccountId}?path=${encodeURIComponent(entry.path)}`, {
        method: 'DELETE',
      });
      onNotify('success', t(lang, 'ลบรายการแล้ว', 'Deleted'), entry.name);
      loadDir();
    } catch (err) {
      onNotify('error', t(lang, 'ลบไม่สำเร็จ', 'Delete failed'), err instanceof Error ? err.message : 'Error');
    }
  }

  async function handleCopy(entry: FileEntry) {
    const target = `${entry.path}.copy`;
    try {
      await apiRequest(`/portal/files/${selectedAccountId}/copy`, {
        method: 'POST',
        body: JSON.stringify({ fromPath: entry.path, toPath: target }),
      });
      onNotify('success', t(lang, 'คัดลอกสำเร็จ', 'Copied'), target);
      loadDir();
    } catch (err) {
      onNotify('error', t(lang, 'คัดลอกไม่สำเร็จ', 'Copy failed'), err instanceof Error ? err.message : 'Error');
    }
  }

  async function handleZip(entry: FileEntry) {
    try {
      const res = await apiRequest<{ archive: string }>(`/portal/files/${selectedAccountId}/zip`, {
        method: 'POST',
        body: JSON.stringify({ targetPath: entry.path, archiveName: `${entry.name}.zip` }),
      });
      onNotify('success', t(lang, 'บีบอัด ZIP สำเร็จ', 'Archive created'), res.archive);
      loadDir();
    } catch (err) {
      onNotify('error', t(lang, 'บีบอัด ZIP ไม่สำเร็จ', 'ZIP failed'), err instanceof Error ? err.message : 'Error');
    }
  }

  async function handleUnzip(entry: FileEntry) {
    try {
      const res = await apiRequest<{ extractedCount: number }>(`/portal/files/${selectedAccountId}/unzip`, {
        method: 'POST',
        body: JSON.stringify({ archivePath: entry.path }),
      });
      onNotify('success', t(lang, 'แตกไฟล์ ZIP สำเร็จ', 'Archive extracted'), `${res.extractedCount} ${t(lang, 'ไฟล์', 'file(s)')}`);
      loadDir();
    } catch (err) {
      onNotify('error', t(lang, 'แตกไฟล์ไม่สำเร็จ', 'Unzip failed'), err instanceof Error ? err.message : 'Error');
    }
  }

  const parentPath = currentPath.includes('/') ? currentPath.slice(0, currentPath.lastIndexOf('/')) : '';

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622]">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-medium text-slate-500">{t(lang, 'บัญชี', 'Account')}</label>
          <select
            value={selectedAccountId}
            onChange={(e) => {
              setSelectedAccountId(Number(e.target.value));
              setCurrentPath('');
            }}
            aria-label={t(lang, 'เลือกบัญชีโฮสติ้งสำหรับ File Manager', 'Select hosting account for File Manager')}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs font-mono"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.account_code} ({a.primary_domain})
              </option>
            ))}
          </select>

          <div className="text-xs font-mono text-slate-600 dark:text-slate-300">
            /public_html/{currentPath}
          </div>
          {currentPath && (
            <button
              type="button"
              onClick={() => setCurrentPath(parentPath)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ArrowUp className="w-3.5 h-3.5" />
              {t(lang, 'ย้อนขึ้น', 'Up')}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                loadDir(currentPath, e.target.value);
              }}
              placeholder={t(lang, 'ค้นหาไฟล์...', 'Search files...')}
              className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] text-xs"
            />
          </div>

          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            {t(lang, 'อัปโหลดไฟล์', 'Upload File')}
            <input type="file" onChange={handleUpload} className="hidden" />
          </label>
        </div>
      </div>

      {/* Quick Create Bar */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <form onSubmit={handleCreateFolder} className="flex gap-2">
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder={t(lang, 'ชื่อโฟลเดอร์ใหม่ (เช่น uploads)', 'New folder name (e.g. uploads)')}
            aria-label={t(lang, 'ชื่อโฟลเดอร์ใหม่', 'New folder name')}
            className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111622] text-xs"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            {t(lang, 'สร้างโฟลเดอร์', 'Create Folder')}
          </button>
        </form>

        <form onSubmit={handleCreateFile} className="flex gap-2">
          <input
            type="text"
            value={newFileName}
            onChange={(e) => setNewFileName(e.target.value)}
            placeholder={t(lang, 'ชื่อไฟล์ใหม่ (เช่น about.html)', 'New file name (e.g. about.html)')}
            aria-label={t(lang, 'ชื่อไฟล์ใหม่', 'New file name')}
            className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111622] text-xs"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <FilePlus className="w-3.5 h-3.5" />
            {t(lang, 'สร้างไฟล์', 'Create File')}
          </button>
        </form>
      </div>

      {/* Directory Listing Table */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111622]">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-3 px-4 font-medium">{t(lang, 'ชื่อไฟล์ / โฟลเดอร์', 'Name')}</th>
                <th className="py-3 px-4 font-medium">{t(lang, 'ขนาด', 'Size')}</th>
                <th className="py-3 px-4 font-medium">{t(lang, 'สิทธิ์ (Octal)', 'Permissions')}</th>
                <th className="py-3 px-4 font-medium">{t(lang, 'แก้ไขล่าสุด', 'Modified')}</th>
                <th className="py-3 px-4 font-medium text-right">{t(lang, 'จัดการ', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
              {loading && (
                <tr>
                  <td colSpan={5} className="py-6 px-4 text-center text-slate-500">
                    {t(lang, 'กำลังโหลดรายการไฟล์...', 'Loading directory contents...')}
                  </td>
                </tr>
              )}
              {!loading && entries.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 px-4 text-center text-slate-500">
                    {t(lang, 'โฟลเดอร์นี้ว่างเปล่า สามารถสร้างไฟล์ โฟลเดอร์ หรืออัปโหลดไฟล์ด้านบนได้ทันที', 'Directory is empty. Create a file, folder, or upload assets above.')}
                  </td>
                </tr>
              )}
              {!loading &&
                entries.map((ent) => (
                  <tr key={ent.path} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                    <td className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => openFile(ent)}
                        className="inline-flex items-center gap-2 font-mono font-medium text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400"
                      >
                        {ent.type === 'directory' ? (
                          <Folder className="w-4 h-4 text-blue-500 shrink-0" />
                        ) : (
                          <FileCode2 className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                        <span>{ent.name}</span>
                      </button>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {ent.type === 'directory' ? '—' : `${ent.size} B`}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      <button
                        type="button"
                        onClick={() => setChmodTarget({ path: ent.path, mode: ent.permissions })}
                        className="inline-flex items-center gap-1 hover:text-blue-500"
                        title={t(lang, 'เปลี่ยนสิทธิ์ไฟล์', 'Change permissions')}
                      >
                        <Lock className="w-3 h-3" />
                        {ent.permissions}
                      </button>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500 dark:text-slate-400">
                      {ent.modifiedAt.slice(0, 16).replace('T', ' ')}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center justify-end gap-1.5">
                        {ent.type === 'file' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openFile(ent)}
                              aria-label={`${t(lang, 'แก้ไข', 'Edit')} ${ent.name}`}
                              className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"
                              title={t(lang, 'แก้ไข', 'Edit')}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                downloadWithAuth(
                                  `/portal/files/${selectedAccountId}/download?path=${encodeURIComponent(ent.path)}`,
                                  ent.name
                                )
                              }
                              aria-label={`${t(lang, 'ดาวน์โหลด', 'Download')} ${ent.name}`}
                              className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"
                              title={t(lang, 'ดาวน์โหลด', 'Download')}
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopy(ent)}
                          aria-label={`${t(lang, 'ทำสำเนา', 'Copy')} ${ent.name}`}
                          className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"
                          title={t(lang, 'ทำสำเนา', 'Duplicate')}
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenameTarget({ from: ent.path, to: ent.path })}
                          className="px-2 py-1 rounded text-[11px] border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          {t(lang, 'เปลี่ยนชื่อ', 'Rename')}
                        </button>
                        {ent.name.endsWith('.zip') ? (
                          <button
                            type="button"
                            onClick={() => handleUnzip(ent)}
                            aria-label={`${t(lang, 'แตกไฟล์', 'Unzip')} ${ent.name}`}
                            className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-emerald-500"
                            title={t(lang, 'แตกไฟล์ ZIP', 'Extract ZIP')}
                          >
                            <PackageOpen className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleZip(ent)}
                            aria-label={`${t(lang, 'บีบอัด', 'Zip')} ${ent.name}`}
                            className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"
                            title={t(lang, 'บีบอัดเป็น ZIP', 'Compress to ZIP')}
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(ent)}
                          aria-label={`${t(lang, 'ลบ', 'Delete')} ${ent.name}`}
                          className="p-1.5 rounded hover:bg-red-500/10 text-red-500"
                          title={t(lang, 'ลบ', 'Delete')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inline Code Editor Modal */}
      {editingFile && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditor}
            className="max-w-3xl w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                {t(lang, 'กำลังแก้ไข:', 'Editing:')} {editingFile.path}
              </h3>
              <button
                type="button"
                onClick={() => setEditingFile(null)}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                {t(lang, 'ยกเลิก', 'Cancel')}
              </button>
            </div>
            <textarea
              rows={14}
              value={editingFile.content}
              onChange={(e) => setEditingFile({ ...editingFile, content: e.target.value })}
              className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingFile(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
              >
                {t(lang, 'ปิด', 'Close')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
              >
                {t(lang, 'บันทึกการเปลี่ยนแปลง', 'Save Changes')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename / Move Modal */}
      {renameTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/portal/files/${selectedAccountId}/rename`, {
                  method: 'POST',
                  body: JSON.stringify({ fromPath: renameTarget.from, toPath: renameTarget.to }),
                });
                onNotify('success', t(lang, 'เปลี่ยนชื่อ / ย้ายตำแหน่งสำเร็จ', 'Renamed / Moved'), renameTarget.to);
                setRenameTarget(null);
                loadDir();
              } catch (err) {
                onNotify('error', t(lang, 'เปลี่ยนชื่อไม่สำเร็จ', 'Rename failed'), err instanceof Error ? err.message : 'Error');
              }
            }}
            className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 space-y-4"
          >
            <h3 className="text-sm font-semibold">{t(lang, 'เปลี่ยนชื่อหรือย้ายตำแหน่งไฟล์', 'Rename or Move Path')}</h3>
            <p className="text-xs text-slate-500">
              {t(lang, 'ต้นทาง:', 'Source:')} <span className="font-mono">{renameTarget.from}</span>{' '}
              {t(lang, 'ระบุชื่อหรือพาธปลายทางใหม่ภายใต้ /public_html', 'Enter a new filename or relative folder path within /public_html.')}
            </p>
            <input
              type="text"
              value={renameTarget.to}
              onChange={(e) => setRenameTarget({ ...renameTarget, to: e.target.value })}
              aria-label={t(lang, 'พาธปลายทาง', 'Target relative path')}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRenameTarget(null)} className="px-3 py-1.5 text-xs">
                {t(lang, 'ยกเลิก', 'Cancel')}
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold">
                {t(lang, 'ยืนยันเปลี่ยนชื่อ / ย้าย', 'Apply Rename / Move')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Chmod Modal */}
      {chmodTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/portal/files/${selectedAccountId}/chmod`, {
                  method: 'POST',
                  body: JSON.stringify({ filePath: chmodTarget.path, mode: chmodTarget.mode }),
                });
                onNotify('success', t(lang, 'อัปเดตสิทธิ์สำเร็จ', 'Permissions updated'), `${chmodTarget.path} -> ${chmodTarget.mode}`);
                setChmodTarget(null);
                loadDir();
              } catch (err) {
                onNotify('error', t(lang, 'ปฏิเสธการเปลี่ยนสิทธิ์', 'chmod denied'), err instanceof Error ? err.message : 'Error');
              }
            }}
            className="max-w-sm w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 space-y-4"
          >
            <h3 className="text-sm font-semibold">{t(lang, 'กำหนดสิทธิ์ไฟล์ (Octal)', 'File Permissions (Octal)')}</h3>
            <p className="text-xs text-slate-500">
              {t(lang, 'นโยบายระบบอนุญาตเฉพาะค่าที่ปลอดภัย (เช่น 644, 750) และบล็อกโหมด 777', 'Policy enforces secure octal modes (e.g. 644, 750). Mode 777 is blocked.')}
            </p>
            <input
              type="text"
              value={chmodTarget.mode}
              onChange={(e) => setChmodTarget({ ...chmodTarget, mode: e.target.value })}
              maxLength={3}
              aria-label={t(lang, 'รหัสสิทธิ์ Octal', 'Octal permissions mode')}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090B10] font-mono text-sm"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setChmodTarget(null)} className="px-3 py-1.5 text-xs">
                {t(lang, 'ยกเลิก', 'Cancel')}
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold">
                {t(lang, 'อัปเดตสิทธิ์', 'Update Mode')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Binary / Size Guard Preview Modal */}
      {binaryPreviewTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 space-y-4">
            <h3 className="text-sm font-semibold">{t(lang, 'ไม่สามารถแสดงตัวอย่างข้อความได้', 'Preview Unavailable')}</h3>
            <p className="text-xs text-slate-500">
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{binaryPreviewTarget.path}</span> ({binaryPreviewTarget.size} bytes): {binaryPreviewTarget.reason}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBinaryPreviewTarget(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
              >
                {t(lang, 'ปิด', 'Close')}
              </button>
              <button
                type="button"
                onClick={() => {
                  downloadWithAuth(
                    `/portal/files/${selectedAccountId}/download?path=${encodeURIComponent(binaryPreviewTarget.path)}`,
                    binaryPreviewTarget.name
                  );
                  setBinaryPreviewTarget(null);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" />
                {t(lang, 'ดาวน์โหลดไฟล์', 'Download File')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 space-y-4">
            <h3 className="text-sm font-semibold text-red-500">{t(lang, 'ยืนยันการลบถาวร', 'Confirm Deletion')}</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {t(
                lang,
                `ต้องการลบ${deleteTarget.type === 'directory' ? 'โฟลเดอร์และไฟล์ภายในทั้งหมด' : 'ไฟล์'}`,
                `Permanently delete ${deleteTarget.type === 'directory' ? 'directory and all contents' : 'file'}`
              )}{' '}
              <span className="font-mono font-semibold">{deleteTarget.path}</span>?{' '}
              {t(lang, 'การดำเนินการนี้ไม่สามารถย้อนกลับได้', 'This cannot be undone.')}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
              >
                {t(lang, 'ยกเลิก', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = deleteTarget;
                  setDeleteTarget(null);
                  await handleDelete(target);
                }}
                className="px-4 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
              >
                {t(lang, 'ลบถาวร', 'Delete Permanently')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
