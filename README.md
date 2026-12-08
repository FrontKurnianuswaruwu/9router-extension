![9Router AI Agent Banner](media/banner.png)

# 9Router AI Agent

Full-featured AI coding assistant extension for **Antigravity IDE**, **Cursor**, and **VS Code** powered by your local or remote **9Router** gateway (`http://localhost:20128/v1`).

---

## Fitur Utama

### 1. Tiga Mode Kerja (Plan · Agent · Ask)
| Mode | Fungsi |
| :--- | :--- |
| **Plan** | Eksplorasi codebase secara *read-only* (`list_directory`, `search_files`, `read_file`, `get_diagnostics`) dan menyusun rencana implementasi terstruktur. Dilengkapi tombol **Execute Plan in Agent Mode →** untuk langsung mengeksekusi rencana. |
| **Agent** | Agen otonom yang bisa membaca, menulis, mengedit file (`write_file`, `edit_file`), dan menjalankan perintah terminal (`run_command`), lengkap dengan konfirmasi **Approve / Reject**. |
| **Ask** | Tanya jawab cepat seputar kode tanpa memodifikasi file workspace. |

### 2. Inline `@` Mentions & Paste Gambar
- Ketik **`@`** di kotak chat untuk langsung mencari dan melampirkan **file** atau **folder** workspace (`@ai-trading-bot/src/`), `@file`, `@selection`, `@problems`, atau `@workspace`.
- Mendukung **paste screenshot langsung (`Ctrl+V`)** atau tombol **`+ 🖼 Image`** untuk model yang mendukung vision.

### 3. Pencarian Cepat, Diff & Revert
- **Full Workspace Search**: Menggunakan `ripgrep` (`rg`) bawaan IDE untuk mencari simbol/teks di seluruh subdirektori workspace secara cepat.
- **Diff & Revert**: Lihat perbandingan perubahan file langsung di editor (**Diff**), batalkan perubahan per file (**↩ Revert File**), atau **↩ Revert** satu turn percakapan sekaligus.
- **Riwayat Chat Tersimpan**: Setiap percakapan tersimpan otomatis per workspace dan bisa dibuka kembali lewat tombol **`🕒`** di header.

---

## Preview Tampilan

![9Router AI Agent Sidebar](media/screenshot-chat.png)

---

## Cara Menggunakan

1. Pastikan **9Router** sudah berjalan (default: `http://localhost:20128/v1`).
2. Buka sidebar **9Router AI** dari Activity Bar (atau tekan `Ctrl+Shift+9` / `Cmd+Shift+9`).
3. Klik ikon **`⚙`** di kanan atas panel untuk mengatur **9Router Base URL** dan **API Key** (jika autentikasi aktif), lalu klik **Save & Connect**.
4. Pilih model dari dropdown, pilih mode **Plan**, **Agent**, atau **Ask**, lalu mulai chat.

---

## Shortcuts & Editor Commands

| Perintah | Shortcut / Lokasi |
| :--- | :--- |
| Buka Sidebar 9Router AI | `Ctrl+Shift+9` (`Cmd+Shift+9` di macOS) |
| Refactor / Edit Selected Code | `Ctrl+Alt+K` (`Cmd+Alt+K` di macOS) |
| Explain Selected Code | Klik kanan di editor → *9Router: Explain Selected Code* |
| Fix Errors in Current File | Klik kanan di editor → *9Router: Fix Errors in Current File* |

---

## Pengaturan (`Settings → nineRouter`)

- `nineRouter.baseUrl` — Endpoint OpenAI-compatible 9Router (default: `http://localhost:20128/v1`).
- `nineRouter.apiKey` — API key 9Router (default: `9router`).
- `nineRouter.defaultModel` — Model default saat startup.
- `nineRouter.autoApproveReadOnly` — Otomatis izinkan tool baca file/pencarian (default: `true`).
- `nineRouter.autoApproveEdits` — Otomatis izinkan edit/tulis file tanpa konfirmasi (default: `false`).
- `nineRouter.autoApproveCommands` — Otomatis izinkan eksekusi perintah terminal (default: `false`).
