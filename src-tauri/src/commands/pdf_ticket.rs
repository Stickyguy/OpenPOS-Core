use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

fn sanitize_folio(folio: &str) -> Result<String, String> {
    let cleaned: String = folio
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if cleaned.is_empty() {
        return Err("Folio inválido para nombrar el archivo PDF".into());
    }
    Ok(cleaned)
}

fn strip_extended_prefix(path: &Path) -> String {
    let raw = path.to_string_lossy().to_string();
    raw.strip_prefix(r"\\?\").unwrap_or(&raw).replace('/', r"\")
}

fn percent_encode_utf8(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            _ => {
                out.push_str(&format!("%{:02X}", b));
            }
        }
    }
    out
}

pub(crate) fn build_whatsapp_url(phone: &str, message: &str) -> Result<String, String> {
    let digits: String = phone.chars().filter(|c| c.is_ascii_digit()).collect();
    let normalized = if digits.is_empty() {
        String::new()
    } else if digits.len() == 10 {
        format!("52{digits}")
    } else if (11..=15).contains(&digits.len()) {
        digits
    } else {
        return Err(
            "Número de WhatsApp inválido. Ingresa 10 dígitos (México) o lada + número.".into(),
        );
    };

    let encoded_msg = percent_encode_utf8(message.trim());
    if encoded_msg.is_empty() {
        Ok(format!("https://wa.me/{normalized}"))
    } else {
        Ok(format!("https://wa.me/{normalized}?text={encoded_msg}"))
    }
}

pub(crate) fn save_pdf_to_dir(
    docs_dir: &Path,
    year_month: &str,
    folio: &str,
    pdf_bytes: &[u8],
) -> Result<PathBuf, String> {
    if pdf_bytes.is_empty() {
        return Err("El PDF generado está vacío".into());
    }
    let safe_folio = sanitize_folio(folio)?;
    let target_dir = docs_dir.join("Tickets_POS").join(year_month);
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("No se pudo crear carpeta de tickets PDF: {e}"))?;

    let file_path = target_dir.join(format!("Ticket_{safe_folio}.pdf"));
    fs::write(&file_path, pdf_bytes)
        .map_err(|e| format!("No se pudo guardar el archivo PDF: {e}"))?;

    Ok(file_path)
}

#[cfg(target_os = "windows")]
mod win {
    use std::ffi::{c_void, OsStr};
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::process::CommandExt;
    use std::path::Path;
    use std::process::Command;
    use std::ptr;
    use std::thread;
    use std::time::Duration;

    type Handle = *mut c_void;
    type Bool = i32;

    const CF_HDROP: u32 = 15;
    const GMEM_MOVEABLE: u32 = 0x0002;
    const GMEM_ZEROINIT: u32 = 0x0040;
    const SW_SHOWNORMAL: i32 = 1;

    #[repr(C)]
    struct SystemTime {
        year: u16,
        month: u16,
        day_of_week: u16,
        day: u16,
        hour: u16,
        minute: u16,
        second: u16,
        milliseconds: u16,
    }

    #[repr(C)]
    pub(crate) struct DropFiles {
        p_files: u32,
        pt_x: i32,
        pt_y: i32,
        f_nc: i32,
        f_wide: i32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetLocalTime(lp_system_time: *mut SystemTime);
        fn GlobalAlloc(u_flags: u32, dw_bytes: usize) -> Handle;
        fn GlobalLock(h_mem: Handle) -> *mut c_void;
        fn GlobalUnlock(h_mem: Handle) -> Bool;
        fn GlobalFree(h_mem: Handle) -> Handle;
        fn GetLastError() -> u32;
    }

    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(h_wnd_new_owner: Handle) -> Bool;
        fn EmptyClipboard() -> Bool;
        fn SetClipboardData(u_format: u32, h_mem: Handle) -> Handle;
        fn CloseClipboard() -> Bool;
    }

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: Handle,
            lp_operation: *const u16,
            lp_file: *const u16,
            lp_parameters: *const u16,
            lp_directory: *const u16,
            n_show_cmd: i32,
        ) -> isize;
    }

    struct ClipboardGuard;

    impl Drop for ClipboardGuard {
        fn drop(&mut self) {
            unsafe {
                CloseClipboard();
            }
        }
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    pub fn current_year_month() -> String {
        let mut st = SystemTime {
            year: 0,
            month: 0,
            day_of_week: 0,
            day: 0,
            hour: 0,
            minute: 0,
            second: 0,
            milliseconds: 0,
        };
        unsafe {
            GetLocalTime(&mut st);
        }
        format!("{:04}-{:02}", st.year, st.month)
    }

    pub(crate) fn build_dropfiles_buffer(file_path: &str) -> Vec<u8> {
        let header_size = std::mem::size_of::<DropFiles>();
        let header = DropFiles {
            p_files: header_size as u32,
            pt_x: 0,
            pt_y: 0,
            f_nc: 0,
            f_wide: 1,
        };

        // CF_HDROP requires a UTF-16 path list terminated by a double NUL.
        let wide: Vec<u16> = OsStr::new(file_path)
            .encode_wide()
            .chain([0u16, 0u16])
            .collect();

        let total_bytes = header_size + wide.len() * std::mem::size_of::<u16>();
        let mut buf = Vec::with_capacity(total_bytes);

        let header_bytes = unsafe {
            std::slice::from_raw_parts(&header as *const DropFiles as *const u8, header_size)
        };
        buf.extend_from_slice(header_bytes);

        for unit in wide {
            buf.extend_from_slice(&unit.to_le_bytes());
        }
        buf
    }

    pub fn copy_file_to_clipboard(file_path: &str) -> Result<(), String> {
        let clean = super::strip_extended_prefix(Path::new(file_path));
        if !Path::new(&clean).exists() {
            return Err(format!("El archivo no existe: {clean}"));
        }

        let payload = build_dropfiles_buffer(&clean);

        unsafe {
            let mut opened = false;
            for _ in 0..5 {
                if OpenClipboard(ptr::null_mut()) != 0 {
                    opened = true;
                    break;
                }
                thread::sleep(Duration::from_millis(25));
            }
            if !opened {
                let err = GetLastError();
                return Err(format!(
                    "No se pudo abrir el portapapeles de Windows (Win32 {err})"
                ));
            }
            let _guard = ClipboardGuard;

            if EmptyClipboard() == 0 {
                let err = GetLastError();
                return Err(format!(
                    "No se pudo limpiar el portapapeles (Win32 {err})"
                ));
            }

            let hmem = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, payload.len());
            if hmem.is_null() {
                return Err("Sin memoria para copiar el archivo al portapapeles".into());
            }

            let dst = GlobalLock(hmem) as *mut u8;
            if dst.is_null() {
                GlobalFree(hmem);
                return Err("No se pudo bloquear memoria del portapapeles".into());
            }
            ptr::copy_nonoverlapping(payload.as_ptr(), dst, payload.len());
            GlobalUnlock(hmem);

            if SetClipboardData(CF_HDROP, hmem).is_null() {
                let err = GetLastError();
                GlobalFree(hmem);
                return Err(format!(
                    "No se pudo copiar el archivo al portapapeles (Win32 {err})"
                ));
            }

            Ok(())
        }
    }

    pub fn reveal_file_in_explorer(file_path: &str) -> Result<(), String> {
        let clean = super::strip_extended_prefix(Path::new(file_path));
        if !Path::new(&clean).exists() {
            return Err(format!("El archivo no existe: {clean}"));
        }

        Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{clean}\""))
            .spawn()
            .map_err(|e| format!("No se pudo abrir el Explorador de Windows: {e}"))?;
        Ok(())
    }

    pub fn open_url_in_system(url: &str) -> Result<(), String> {
        let wide_op = to_wide_null("open");
        let wide_url = to_wide_null(url);
        let code = unsafe {
            ShellExecuteW(
                ptr::null_mut(),
                wide_op.as_ptr(),
                wide_url.as_ptr(),
                ptr::null(),
                ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        if code <= 32 {
            return Err(format!(
                "No se pudo abrir WhatsApp en el navegador (ShellExecute {code})"
            ));
        }
        Ok(())
    }
}

#[cfg(not(target_os = "windows"))]
mod win {
    pub fn current_year_month() -> String {
        "2026-01".to_string()
    }
    pub fn copy_file_to_clipboard(_file_path: &str) -> Result<(), String> {
        Err("CF_HDROP solo está soportado en Windows".into())
    }
    pub fn reveal_file_in_explorer(_file_path: &str) -> Result<(), String> {
        Err("Explorer solo está soportado en Windows".into())
    }
    pub fn open_url_in_system(_url: &str) -> Result<(), String> {
        Err("Apertura nativa solo soportada en Windows".into())
    }
}

#[tauri::command]
pub fn save_ticket_pdf(
    app: AppHandle,
    folio: String,
    pdf_bytes: Vec<u8>,
) -> Result<String, String> {
    let docs_dir = app
        .path()
        .document_dir()
        .map_err(|e| format!("No se pudo resolver la carpeta Documentos: {e}"))?;
    let ym = win::current_year_month();
    let saved = save_pdf_to_dir(&docs_dir, &ym, &folio, &pdf_bytes)?;
    Ok(strip_extended_prefix(&saved))
}

#[tauri::command]
pub fn copy_file_to_clipboard(file_path: String) -> Result<(), String> {
    win::copy_file_to_clipboard(&file_path)
}

#[tauri::command]
pub fn reveal_file_in_explorer(file_path: String) -> Result<(), String> {
    win::reveal_file_in_explorer(&file_path)
}

#[tauri::command]
pub fn open_whatsapp_chat(phone: String, message: String) -> Result<(), String> {
    let url = build_whatsapp_url(&phone, &message)?;
    win::open_url_in_system(&url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_whatsapp_url_with_mexico_prefix_and_utf8_encoding() {
        let url = build_whatsapp_url("55 1234-5678", "Hola, ticket V-000001 de Papelería Ñ").unwrap();
        assert!(url.starts_with("https://wa.me/525512345678?text="));
        assert!(url.contains("Papeler%C3%ADa%20%C3%91"));

        let no_phone = build_whatsapp_url("", "Hola").unwrap();
        assert_eq!(no_phone, "https://wa.me/?text=Hola");

        assert!(build_whatsapp_url("12345", "Hola").is_err());
    }

    #[test]
    fn saves_pdf_into_monthly_subfolder_and_sanitizes_folio() {
        let base = std::env::temp_dir().join("openpos_pdf_test");
        let _ = fs::remove_dir_all(&base);

        let path = save_pdf_to_dir(&base, "2026-12", "V-000042", b"%PDF-1.4\n").unwrap();
        assert!(path.ends_with(Path::new("Tickets_POS").join("2026-12").join("Ticket_V-000042.pdf")));
        assert_eq!(fs::read(&path).unwrap(), b"%PDF-1.4\n");

        // Path traversal characters are stripped cleanly.
        let safe = sanitize_folio("../../V-000001").unwrap();
        assert_eq!(safe, "V-000001");

        let _ = fs::remove_dir_all(&base);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn dropfiles_buffer_has_exact_win32_header_and_double_null_utf16() {
        let buf = win::build_dropfiles_buffer(r"C:\Tickets\Ticket_V-000001.pdf");
        assert_eq!(u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]), 20);
        assert_eq!(i32::from_le_bytes([buf[16], buf[17], buf[18], buf[19]]), 1);
        // Must end with two UTF-16 NUL code units (4 zero bytes).
        assert_eq!(&buf[buf.len() - 4..], &[0, 0, 0, 0]);
    }
}
