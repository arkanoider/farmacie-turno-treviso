//! Pharmacies on duty in the province of Belluno, from the calendar of
//! Farmacia del Piave: https://turni.farmaciedelpiave.it/?ricerca=DD.MM.YYYY
//!
//! Each pharmacy is a `.farmacia` box with the name (`.nome_farmacia`), the
//! address followed by the comune and, for a frazione, its name in brackets
//! (`.mappa_farmacia`, e.g. "Via Pian delle Feste, 13 BELLUNO (Castion)"),
//! and the duty hours (`.orari_turni`, e.g. "19:00 - 19:00"). Duties last a
//! week, from Friday evening to the next Friday.
//!
//! The site gives no phone and no coordinates: the position is the one of
//! the comune (see `belluno_places`), so distances are approximate.

use crate::belluno_places::PLACES;
use chrono::NaiveDate;
use farmacie_turno_treviso::FarmaciaTurno;
use reqwest::{Client, Url};
use scraper::{ElementRef, Html, Selector};

const BASE_URL: &str = "https://turni.farmaciedelpiave.it/";

fn text(el: ElementRef) -> String {
    el.text().collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Upper-case without accents, for looking up places.
fn place_key(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            'à' | 'á' | 'À' => 'A',
            'è' | 'é' | 'È' | 'É' => 'E',
            'ì' | 'í' => 'I',
            'ò' | 'ó' => 'O',
            'ù' | 'ú' => 'U',
            '’' => '\'',
            c => c,
        })
        .collect::<String>()
        .to_uppercase()
        .split_whitespace()
        // "ARSIE'" is "Arsiè" written without the accent.
        .map(|w| w.trim_end_matches('\''))
        .collect::<Vec<_>>()
        .join(" ")
}

/// Position of a place of the province (comune or former comune).
pub fn place_position(name: &str) -> Option<(f64, f64)> {
    let key = place_key(name);
    PLACES
        .iter()
        .find(|(n, _, _)| *n == key)
        .map(|(_, lat, lng)| (*lat, *lng))
}

/// "Via Pian delle Feste, 13 BELLUNO (Castion)"
///   → ("Via Pian delle Feste, 13", "BELLUNO", Some("Castion")).
/// The comune is the run of upper-case words at the end of the address.
pub fn split_address(raw: &str) -> (String, String, Option<String>) {
    let mut rest = raw.trim();
    let mut frazione = None;
    if rest.ends_with(')')
        && let Some(open) = rest.rfind('(')
    {
        let f = rest[open + 1..rest.len() - 1].trim();
        if !f.is_empty() {
            frazione = Some(f.to_string());
        }
        rest = rest[..open].trim_end();
    }
    let words: Vec<&str> = rest.split_whitespace().collect();
    let is_place_word = |w: &str| {
        !w.chars().any(|c| c.is_lowercase() || c.is_ascii_digit())
            && w.chars().any(|c| c.is_alphabetic())
    };
    let n = words.iter().rev().take_while(|w| is_place_word(w)).count();
    let split = words.len() - n;
    (words[..split].join(" "), words[split..].join(" "), frazione)
}

/// "19:00 - 19:00" → "19:00"
fn start_time(hours: &str) -> Option<String> {
    let t = hours.split('-').next()?.trim();
    (t.len() >= 4 && t.contains(':')).then(|| t.to_string())
}

fn slugify(s: &str) -> String {
    let mut out = String::new();
    for c in place_key(s).chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    out.trim_matches('-').to_string()
}

/// Pharmacies listed on one day's page.
pub fn parse_page(html: &str, date: NaiveDate, weekday_label: &str) -> Vec<FarmaciaTurno> {
    let doc = Html::parse_document(html);
    let boxes = Selector::parse(".farmacia").unwrap();
    let name_sel = Selector::parse(".nome_farmacia").unwrap();
    let addr_sel = Selector::parse(".mappa_farmacia a").unwrap();
    let hours_sel = Selector::parse(".orari_turni").unwrap();
    let page_url = format!("{BASE_URL}?ricerca={}", date.format("%d.%m.%Y"));

    let mut out = Vec::new();
    for b in doc.select(&boxes) {
        let Some(name) = b.select(&name_sel).next().map(text).filter(|n| !n.is_empty()) else {
            continue;
        };
        let raw_address = b.select(&addr_sel).next().map(text).unwrap_or_default();
        let (street, comune, frazione) = split_address(&raw_address);
        let hours = b.select(&hours_sel).next().map(text).unwrap_or_default();

        let position = place_position(&comune);
        if position.is_none() && !comune.is_empty() {
            eprintln!("  Belluno: no position for \"{comune}\" ({name})");
        }
        // Shown as the locality: "CASTION (BELLUNO)" for a frazione.
        let locality = match &frazione {
            Some(f) => format!("{} ({comune})", f.to_uppercase()),
            None => comune.clone(),
        };
        let destination = format!("{street}, {} {comune} BL", frazione.clone().unwrap_or_default());
        let maps_url = Url::parse_with_params(
            "https://www.google.com/maps/dir/",
            &[("api", "1"), ("destination", destination.split_whitespace().collect::<Vec<_>>().join(" ").as_str())],
        )
        .ok()
        .map(String::from);
        let turno_note = start_time(&hours)
            .map(|t| format!("turno settimanale, da venerdì alle {t}"));

        out.push(FarmaciaTurno {
            url: format!("{page_url}#{}", slugify(&name)),
            name,
            comune: locality,
            address: street,
            phone: None,
            turno_note,
            maps_url,
            lat: position.map(|p| p.0),
            lng: position.map(|p| p.1),
            province: "BL",
            approx_position: true,
            date,
            weekday_label: weekday_label.to_string(),
        });
    }
    out
}

/// Fetch the pharmacies on duty on `date`.
pub async fn fetch_turni(
    client: &Client,
    date: NaiveDate,
    weekday_label: &str,
) -> Result<Vec<FarmaciaTurno>, Box<dyn std::error::Error>> {
    let url = format!("{BASE_URL}?ricerca={}", date.format("%d.%m.%Y"));
    let html = client
        .get(&url)
        .header(
            reqwest::header::USER_AGENT,
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
             (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
        )
        .send()
        .await?
        .error_for_status()?
        .text()
        .await?;
    Ok(parse_page(&html, date, weekday_label))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses() {
        assert_eq!(
            split_address("Via Pian delle Feste, 13 BELLUNO (Castion)"),
            ("Via Pian delle Feste, 13".into(), "BELLUNO".into(), Some("Castion".into()))
        );
        assert_eq!(
            split_address("Piazzale Roma, 1/A CHIES D'ALPAGO (LAMOSANO)"),
            ("Piazzale Roma, 1/A".into(), "CHIES D'ALPAGO".into(), Some("LAMOSANO".into()))
        );
        assert_eq!(
            split_address("Via IV Novembre 1918, 77 COMELICO SUPERIORE (Candide)"),
            ("Via IV Novembre 1918, 77".into(), "COMELICO SUPERIORE".into(), Some("Candide".into()))
        );
        assert_eq!(
            split_address("Via Crociera, 24 ARSIE'"),
            ("Via Crociera, 24".into(), "ARSIE'".into(), None)
        );
        assert_eq!(
            split_address("Via Roma, 112/114 FORNO DI ZOLDO"),
            ("Via Roma, 112/114".into(), "FORNO DI ZOLDO".into(), None)
        );
    }

    #[test]
    fn positions() {
        assert!(place_position("BELLUNO").is_some());
        assert!(place_position("CORTINA D'AMPEZZO").is_some());
        assert!(place_position("FORNO DI ZOLDO").is_some());
        assert!(place_position("CASTELLAVAZZO").is_some());
        assert_eq!(place_position("ARSIE'"), place_position("Arsiè"));
        assert!(place_position("ARSIE'").is_some());
        assert!(place_position("NOWHERE").is_none());
    }

    const PAGE: &str = r##"
<div class="giorno col-xs-12">Domenica 20 Dicembre 2026</div>
<div class="farmacia col-md-3"><div class="box-farmacia">
  <p class="nome_farmacia ">
      COMUNALE CHIES D'ALPAGO
   </p>
  <p class="mappa_farmacia "><a href="javascript:void(0);" onclick="x">
      Piazzale&#32;Roma&#44;&#32;1&#47;A&#32;CHIES&#32;D&#39;ALPAGO&#32;&#40;LAMOSANO&#41;&#32;
    <i class="fa fa-caret-square-o-right"></i></a></p>
  <p class="orari_turni  col-xs-12">19:00&nbsp;-&nbsp;19:00</p>
</div></div>
<div class="farmacia col-md-3"><div class="box-farmacia">
  <p class="nome_farmacia ">INTERNAZIONALE</p>
  <p class="mappa_farmacia "><a href="#">Corso&#32;Italia&#44;&#32;151&#32;CORTINA&#32;D&#39;AMPEZZO&#32;</a></p>
  <p class="orari_turni">19:30&nbsp;-&nbsp;19:30</p>
</div></div>"##;

    #[test]
    fn page() {
        let date = NaiveDate::from_ymd_opt(2026, 12, 20).unwrap();
        let items = parse_page(PAGE, date, "Domenica");
        assert_eq!(items.len(), 2);
        let chies = &items[0];
        assert_eq!(chies.name, "COMUNALE CHIES D'ALPAGO");
        assert_eq!(chies.address, "Piazzale Roma, 1/A");
        assert_eq!(chies.comune, "LAMOSANO (CHIES D'ALPAGO)");
        assert!(chies.lat.is_some() && chies.approx_position);
        assert_eq!(chies.province, "BL");
        assert_eq!(
            chies.turno_note.as_deref(),
            Some("turno settimanale, da venerdì alle 19:00")
        );
        assert!(chies.maps_url.as_deref().unwrap().starts_with("https://www.google.com/maps/dir/?api=1&destination=Piazzale"));
        assert_eq!(items[1].comune, "CORTINA D'AMPEZZO");
        assert!(items[1].turno_note.as_deref().unwrap().contains("19:30"));
        assert!(items[1].url.ends_with("?ricerca=20.12.2026#internazionale"));
    }
}
