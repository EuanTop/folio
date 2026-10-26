use std::{fs, io::{self, Read}};
use hayagriva::{BibliographyDriver, BibliographyRequest, CitationRequest, CitationItem};
use hayagriva::citationberg::{IndependentStyle, LocaleFile, LocaleCode, json::Item};
use hayagriva::BufWriteFormat;
use serde::Deserialize;

#[derive(Deserialize)]
struct Input { items: Vec<Item>, style: String, locales: Vec<String>, locale: String }
fn run() -> Result<(), Box<dyn std::error::Error>> {
    let mut input = String::new(); io::stdin().read_to_string(&mut input)?;
    let req: Input = serde_json::from_str(&input)?;
    let style = IndependentStyle::from_xml(&fs::read_to_string(&req.style)?)?;
    let locales: Vec<_> = req.locales.iter().map(|p| fs::read_to_string(p).and_then(|s| LocaleFile::from_xml(&s).map(Into::into).map_err(io::Error::other))).collect::<Result<_,_>>()?;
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
    println!("{}", serde_json::json!({"entries": rows})); Ok(())
}
fn main() { if let Err(e) = run() { eprintln!("{e}"); std::process::exit(1); } }
