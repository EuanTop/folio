use hayagriva::{BibliographyDriver, BibliographyRequest, CitationRequest, CitationItem};
use hayagriva::citationberg::{IndependentStyle, LocaleFile, LocaleCode, json::Item};
use hayagriva::BufWriteFormat;
use serde::Deserialize;

#[derive(Deserialize)]
struct Input { items: Vec<Item>, style: String, locales: Vec<String>, locale: String }
pub fn render(input: &str) -> Result<String, Box<dyn std::error::Error>> {
    let req: Input = serde_json::from_str(&input)?;
    let style = IndependentStyle::from_xml(&req.style)?;
    let locales: Vec<_> = req.locales.iter().map(|s| LocaleFile::from_xml(s).map(Into::into)).collect::<Result<_,_>>()?;
    let locale = LocaleCode(req.locale);
    let mut driver = BibliographyDriver::new();
    for item in &req.items { driver.citation(CitationRequest::new(vec![CitationItem::with_entry(item)], &style, Some(locale.clone()), &locales, None)); }
    let result = driver.finish(BibliographyRequest::new(&style, Some(locale), &locales));
    let mut rows = Vec::new();
    for row in result.bibliography.ok_or("This style does not define a bibliography")?.items {
        let mut html = String::new(); let mut text = String::new();
        if let Some(prefix) = row.first_field { prefix.write_buf(&mut html, BufWriteFormat::Html)?; prefix.write_buf(&mut text, BufWriteFormat::Plain)?; html.push(' '); text.push(' '); }
        row.content.write_buf(&mut html, BufWriteFormat::Html)?;
        row.content.write_buf(&mut text, BufWriteFormat::Plain)?;
        rows.push(serde_json::json!({"html":html,"text":text}));
    }
    Ok(serde_json::json!({"entries": rows}).to_string())
}

#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let v = vec![0u8; len].into_boxed_slice(); Box::into_raw(v) as *mut u8
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    unsafe { drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len))); }
}
static mut RESULT_LEN: usize = 0;
#[unsafe(no_mangle)]
pub extern "C" fn result_len() -> usize { unsafe { RESULT_LEN } }
#[unsafe(no_mangle)]
pub unsafe extern "C" fn format_json(ptr: *const u8, len: usize) -> *mut u8 {
    let input = unsafe { std::slice::from_raw_parts(ptr, len) };
    let output = match std::str::from_utf8(input) {
        Ok(s) => render(s).unwrap_or_else(|e| serde_json::json!({"error":e.to_string()}).to_string()),
        Err(e) => serde_json::json!({"error":e.to_string()}).to_string(),
    }.into_bytes().into_boxed_slice();
    unsafe { RESULT_LEN = output.len(); }
    Box::into_raw(output) as *mut u8
}
