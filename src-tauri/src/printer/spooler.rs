#[cfg(target_os = "windows")]
mod win {
    use std::ffi::{c_void, OsStr, OsString};
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use std::ptr;

    type Handle = *mut c_void;
    type Bool = i32;

    const PRINTER_ENUM_LOCAL: u32 = 0x0000_0002;
    const PRINTER_ENUM_CONNECTIONS: u32 = 0x0000_0004;
    const ERROR_INSUFFICIENT_BUFFER: u32 = 122;

    #[repr(C)]
    struct DocInfo1W {
        p_doc_name: *const u16,
        p_output_file: *const u16,
        p_datatype: *const u16,
    }

    #[repr(C)]
    struct PrinterInfo4W {
        p_printer_name: *mut u16,
        p_server_name: *mut u16,
        attributes: u32,
    }

    #[link(name = "winspool")]
    extern "system" {
        fn OpenPrinterW(
            p_printer_name: *const u16,
            ph_printer: *mut Handle,
            p_default: *const c_void,
        ) -> Bool;
        fn ClosePrinter(h_printer: Handle) -> Bool;
        fn StartDocPrinterW(
            h_printer: Handle,
            level: u32,
            p_doc_info: *const DocInfo1W,
        ) -> u32;
        fn EndDocPrinter(h_printer: Handle) -> Bool;
        fn StartPagePrinter(h_printer: Handle) -> Bool;
        fn EndPagePrinter(h_printer: Handle) -> Bool;
        fn WritePrinter(
            h_printer: Handle,
            p_buf: *const c_void,
            cb_buf: u32,
            pc_written: *mut u32,
        ) -> Bool;
        fn EnumPrintersW(
            flags: u32,
            name: *const u16,
            level: u32,
            p_printer_enum: *mut u8,
            cb_buf: u32,
            pcb_needed: *mut u32,
            pc_returned: *mut u32,
        ) -> Bool;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetLastError() -> u32;
    }

    struct PrinterHandle(Handle);

    impl Drop for PrinterHandle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    ClosePrinter(self.0);
                }
            }
        }
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    unsafe fn wide_ptr_to_string(ptr: *const u16) -> Option<String> {
        if ptr.is_null() {
            return None;
        }
        let mut len = 0usize;
        while *ptr.add(len) != 0 {
            len += 1;
        }
        let slice = std::slice::from_raw_parts(ptr, len);
        Some(OsString::from_wide(slice).to_string_lossy().into_owned())
    }

    pub fn list_system_printers() -> Result<Vec<String>, String> {
        let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        let mut needed: u32 = 0;
        let mut returned: u32 = 0;

        unsafe {
            let ok = EnumPrintersW(
                flags,
                ptr::null(),
                4,
                ptr::null_mut(),
                0,
                &mut needed,
                &mut returned,
            );
            if ok == 0 {
                let err = GetLastError();
                if err != ERROR_INSUFFICIENT_BUFFER && needed == 0 {
                    return Err(format!("No se pudieron listar las impresoras (Win32 {err})"));
                }
            }

            if needed == 0 {
                return Ok(Vec::new());
            }

            let mut buf = vec![0u8; needed as usize];
            let ok2 = EnumPrintersW(
                flags,
                ptr::null(),
                4,
                buf.as_mut_ptr(),
                needed,
                &mut needed,
                &mut returned,
            );
            if ok2 == 0 {
                let err = GetLastError();
                return Err(format!("Error enumerando impresoras (Win32 {err})"));
            }

            let entries = std::slice::from_raw_parts(
                buf.as_ptr() as *const PrinterInfo4W,
                returned as usize,
            );
            let mut names: Vec<String> = entries
                .iter()
                .filter_map(|e| wide_ptr_to_string(e.p_printer_name))
                .filter(|name| !name.trim().is_empty())
                .collect();
            names.sort_by_key(|n| n.to_lowercase());
            names.dedup();
            Ok(names)
        }
    }

    pub fn send_raw_bytes(printer_name: &str, data: &[u8]) -> Result<(), String> {
        let trimmed = printer_name.trim();
        if trimmed.is_empty() {
            return Err("No hay impresora configurada. Selecciónala en Configuración.".into());
        }
        if data.is_empty() {
            return Ok(());
        }

        let wide_name = to_wide_null(trimmed);
        let wide_doc = to_wide_null("OpenPOS Ticket");
        let wide_datatype = to_wide_null("RAW");

        unsafe {
            let mut raw_handle: Handle = ptr::null_mut();
            if OpenPrinterW(wide_name.as_ptr(), &mut raw_handle, ptr::null()) == 0 {
                let err = GetLastError();
                return Err(format!(
                    "No se pudo abrir la impresora '{trimmed}' (Win32 {err})"
                ));
            }
            let guard = PrinterHandle(raw_handle);

            let doc_info = DocInfo1W {
                p_doc_name: wide_doc.as_ptr(),
                p_output_file: ptr::null(),
                p_datatype: wide_datatype.as_ptr(),
            };

            if StartDocPrinterW(guard.0, 1, &doc_info) == 0 {
                let err = GetLastError();
                return Err(format!(
                    "No se pudo iniciar el trabajo de impresión en '{trimmed}' (Win32 {err})"
                ));
            }

            let page_started = StartPagePrinter(guard.0) != 0;
            if !page_started {
                let err = GetLastError();
                EndDocPrinter(guard.0);
                return Err(format!(
                    "No se pudo iniciar página en '{trimmed}' (Win32 {err})"
                ));
            }

            let mut offset = 0usize;
            while offset < data.len() {
                let chunk = &data[offset..];
                let to_write = chunk.len().min(u32::MAX as usize) as u32;
                let mut written: u32 = 0;
                if WritePrinter(
                    guard.0,
                    chunk.as_ptr() as *const c_void,
                    to_write,
                    &mut written,
                ) == 0
                {
                    let err = GetLastError();
                    EndPagePrinter(guard.0);
                    EndDocPrinter(guard.0);
                    return Err(format!(
                        "Error enviando bytes RAW a '{trimmed}' (Win32 {err})"
                    ));
                }
                if written == 0 {
                    EndPagePrinter(guard.0);
                    EndDocPrinter(guard.0);
                    return Err(format!(
                        "La impresora '{trimmed}' dejó de aceptar datos"
                    ));
                }
                offset += written as usize;
            }

            EndPagePrinter(guard.0);
            EndDocPrinter(guard.0);
            Ok(())
        }
    }
}

#[cfg(target_os = "windows")]
pub use win::{list_system_printers, send_raw_bytes};

#[cfg(not(target_os = "windows"))]
pub fn list_system_printers() -> Result<Vec<String>, String> {
    Ok(Vec::new())
}

#[cfg(not(target_os = "windows"))]
pub fn send_raw_bytes(_printer_name: &str, _data: &[u8]) -> Result<(), String> {
    Err("La impresión RAW vía Spooler solo está soportada en Windows".into())
}
