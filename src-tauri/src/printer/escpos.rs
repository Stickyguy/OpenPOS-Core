pub const ESC_INIT: &[u8] = &[0x1B, 0x40];
pub const ESC_CP850: &[u8] = &[0x1B, 0x74, 0x02];
pub const ESC_ALIGN_LEFT: &[u8] = &[0x1B, 0x61, 0x00];
pub const ESC_ALIGN_CENTER: &[u8] = &[0x1B, 0x61, 0x01];
pub const ESC_ALIGN_RIGHT: &[u8] = &[0x1B, 0x61, 0x02];
pub const ESC_BOLD_ON: &[u8] = &[0x1B, 0x45, 0x01];
pub const ESC_BOLD_OFF: &[u8] = &[0x1B, 0x45, 0x00];
pub const GS_PARTIAL_CUT: &[u8] = &[0x1D, 0x56, 0x42, 0x00];
pub const ESC_OPEN_DRAWER: &[u8] = &[0x1B, 0x70, 0x00, 0x19, 0xFA];

pub fn paper_columns(paper_width_mm: u8) -> usize {
    if paper_width_mm >= 80 {
        48
    } else {
        32
    }
}

/// Converts UTF-8 text to single-byte CP850 (Multilingual Latin 1) bytes safe for ESC/POS printers.
pub fn encode_cp850(text: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len());
    for ch in text.chars() {
        let byte = match ch {
            '\n' | '\r' | '\t' => ch as u8,
            ' '..='~' => ch as u8,
            'á' => 0xA0,
            'é' => 0x82,
            'í' => 0xA1,
            'ó' => 0xA2,
            'ú' => 0xA3,
            'Á' => 0xB5,
            'É' => 0x90,
            'Í' => 0xD6,
            'Ó' => 0xE0,
            'Ú' => 0xE9,
            'ñ' => 0xA4,
            'Ñ' => 0xA5,
            'ü' => 0x81,
            'Ü' => 0x9A,
            '¿' => 0xA8,
            '¡' => 0xAD,
            '°' => 0xF8,
            'º' => 0xA7,
            'ª' => 0xA6,
            '¢' => 0xBD,
            '£' => 0x9C,
            '¥' => 0xBE,
            '×' => 0x9E,
            '—' | '–' => b'-',
            _ => b'?',
        };
        out.push(byte);
    }
    out
}

pub fn truncate_chars(text: &str, max_chars: usize) -> String {
    if max_chars == 0 {
        return String::new();
    }
    let count = text.chars().count();
    if count <= max_chars {
        return text.to_string();
    }
    if max_chars <= 1 {
        return text.chars().take(max_chars).collect();
    }
    let mut s: String = text.chars().take(max_chars - 1).collect();
    s.push('.');
    s
}

pub fn wrap_chars(text: &str, max_chars: usize) -> Vec<String> {
    if max_chars == 0 {
        return Vec::new();
    }
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }

    let mut lines = Vec::new();
    for raw_line in trimmed.lines() {
        let mut current = String::new();
        for word in raw_line.split_whitespace() {
            let word_len = word.chars().count();
            let cur_len = current.chars().count();
            if cur_len == 0 {
                if word_len <= max_chars {
                    current.push_str(word);
                } else {
                    // Hard-split oversized single token so no line ever exceeds max_chars.
                    let mut chunk = String::new();
                    for ch in word.chars() {
                        if chunk.chars().count() == max_chars {
                            lines.push(std::mem::take(&mut chunk));
                        }
                        chunk.push(ch);
                    }
                    current = chunk;
                }
            } else if cur_len + 1 + word_len <= max_chars {
                current.push(' ');
                current.push_str(word);
            } else {
                lines.push(std::mem::take(&mut current));
                if word_len <= max_chars {
                    current.push_str(word);
                } else {
                    let mut chunk = String::new();
                    for ch in word.chars() {
                        if chunk.chars().count() == max_chars {
                            lines.push(std::mem::take(&mut chunk));
                        }
                        chunk.push(ch);
                    }
                    current = chunk;
                }
            }
        }
        if !current.is_empty() {
            lines.push(current);
        }
    }
    lines
}

pub struct RenderedTicket {
    pub raw: Vec<u8>,
    pub preview: String,
}

pub struct TicketBuilder {
    cols: usize,
    raw: Vec<u8>,
    preview_lines: Vec<String>,
}

impl TicketBuilder {
    pub fn new(paper_width_mm: u8) -> Self {
        let mut raw = Vec::with_capacity(512);
        raw.extend_from_slice(ESC_INIT);
        raw.extend_from_slice(ESC_CP850);
        Self {
            cols: paper_columns(paper_width_mm),
            raw,
            preview_lines: Vec::with_capacity(32),
        }
    }

    pub fn cols(&self) -> usize {
        self.cols
    }

    fn emit_line_raw(&mut self, align: &[u8], bold: bool, text: &str) {
        self.raw.extend_from_slice(align);
        if bold {
            self.raw.extend_from_slice(ESC_BOLD_ON);
        }
        self.raw.extend_from_slice(&encode_cp850(text));
        self.raw.push(b'\n');
        if bold {
            self.raw.extend_from_slice(ESC_BOLD_OFF);
        }
    }

    pub fn line_left(&mut self, text: &str, bold: bool) {
        let fitted = truncate_chars(text, self.cols);
        self.emit_line_raw(ESC_ALIGN_LEFT, bold, &fitted);
        self.preview_lines.push(fitted);
    }

    pub fn wrapped_left(&mut self, text: &str, bold: bool) {
        for line in wrap_chars(text, self.cols) {
            self.line_left(&line, bold);
        }
    }

    pub fn line_center(&mut self, text: &str, bold: bool) {
        let fitted = truncate_chars(text, self.cols);
        self.emit_line_raw(ESC_ALIGN_CENTER, bold, &fitted);

        let len = fitted.chars().count();
        let left_pad = (self.cols.saturating_sub(len)) / 2;
        self.preview_lines
            .push(format!("{}{}", " ".repeat(left_pad), fitted));
    }

    pub fn wrapped_center(&mut self, text: &str, bold: bool) {
        for line in wrap_chars(text, self.cols) {
            self.line_center(&line, bold);
        }
    }

    pub fn line_right(&mut self, text: &str, bold: bool) {
        let fitted = truncate_chars(text, self.cols);
        self.emit_line_raw(ESC_ALIGN_RIGHT, bold, &fitted);

        let len = fitted.chars().count();
        let left_pad = self.cols.saturating_sub(len);
        self.preview_lines
            .push(format!("{}{}", " ".repeat(left_pad), fitted));
    }

    pub fn row_lr(&mut self, left: &str, right: &str, bold: bool) {
        let right_fitted = truncate_chars(right, self.cols);
        let right_len = right_fitted.chars().count();
        let max_left = self.cols.saturating_sub(right_len + 1);
        let left_fitted = truncate_chars(left, max_left);
        let left_len = left_fitted.chars().count();
        let gap = self.cols.saturating_sub(left_len + right_len).max(1);

        let composed = if left_fitted.is_empty() {
            format!("{}{}", " ".repeat(self.cols.saturating_sub(right_len)), right_fitted)
        } else {
            format!("{}{}{}", left_fitted, " ".repeat(gap), right_fitted)
        };

        let exact = truncate_chars(&composed, self.cols);
        self.emit_line_raw(ESC_ALIGN_LEFT, bold, &exact);
        self.preview_lines.push(exact);
    }

    pub fn separator(&mut self, ch: char) {
        let line: String = std::iter::repeat_n(ch, self.cols).collect();
        self.emit_line_raw(ESC_ALIGN_LEFT, false, &line);
        self.preview_lines.push(line);
    }

    pub fn blank_line(&mut self) {
        self.raw.push(b'\n');
        self.preview_lines.push(String::new());
    }

    pub fn cut(&mut self) {
        self.raw.extend_from_slice(b"\n\n\n");
        self.raw.extend_from_slice(GS_PARTIAL_CUT);
    }

    pub fn open_drawer(&mut self) {
        self.raw.extend_from_slice(ESC_OPEN_DRAWER);
    }

    pub fn finish(self) -> RenderedTicket {
        RenderedTicket {
            raw: self.raw,
            preview: self.preview_lines.join("\n"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formatted_lines_never_exceed_32_or_48_chars() {
        for (width, max_cols) in [(58u8, 32usize), (80u8, 48usize)] {
            let mut tb = TicketBuilder::new(width);
            tb.wrapped_center(
                "Papelería y Copias La Esperanza del Centro Histórico Sucursal Principal",
                true,
            );
            tb.separator('=');
            tb.line_left(
                "Cuaderno profesional Scribe cuadro grande 100 hojas pasta dura edición especial",
                false,
            );
            tb.row_lr(
                "Nombre exageradamente largo de artículo de papelería",
                "$12,345.67",
                true,
            );
            tb.line_right("TOTAL: $12,345.67", true);
            tb.wrapped_left("PalabraSinEspaciosExtremadamenteLargaParaProbarCorteSeguro1234567890", false);
            tb.separator('-');
            let rendered = tb.finish();

            assert!(!rendered.preview.is_empty());
            for line in rendered.preview.lines() {
                assert!(
                    line.chars().count() <= max_cols,
                    "Width {width}mm line exceeded {max_cols} chars ({}): '{line}'",
                    line.chars().count()
                );
            }
        }
    }

    #[test]
    fn encodes_spanish_accents_and_enie_in_cp850() {
        let encoded = encode_cp850("Papelería ñÑ áéíóú ¿¡");
        assert_eq!(
            encoded,
            vec![
                b'P', b'a', b'p', b'e', b'l', b'e', b'r', 0xA1, b'a', b' ',
                0xA4, 0xA5, b' ',
                0xA0, 0x82, 0xA1, 0xA2, 0xA3, b' ',
                0xA8, 0xAD,
            ]
        );
        // Unsupported emoji falls back safely to '?'.
        assert_eq!(encode_cp850("OK😀"), vec![b'O', b'K', b'?']);
    }

    #[test]
    fn includes_init_cp850_cut_and_exact_rj11_drawer_bytes() {
        let mut with_drawer = TicketBuilder::new(58);
        with_drawer.line_left("Prueba", false);
        with_drawer.cut();
        with_drawer.open_drawer();
        let raw_with = with_drawer.finish().raw;

        assert!(raw_with.starts_with(&[0x1B, 0x40, 0x1B, 0x74, 0x02]));
        assert!(raw_with.windows(4).any(|w| w == GS_PARTIAL_CUT));
        assert!(raw_with.windows(5).any(|w| w == ESC_OPEN_DRAWER));

        let mut without_drawer = TicketBuilder::new(58);
        without_drawer.line_left("Prueba", false);
        without_drawer.cut();
        let raw_without = without_drawer.finish().raw;
        assert!(!raw_without.windows(5).any(|w| w == ESC_OPEN_DRAWER));
    }
}
