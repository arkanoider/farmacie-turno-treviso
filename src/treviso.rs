use chrono::NaiveDate;
use farmacie_turno_treviso::FarmaciaTurno;
use reqwest::Client;
use scraper::{Html, Selector};

const BASE_URL: &str =
    "https://ordinefarmacistitreviso.it/per-il-cittadino/elenco-farmacie-e-turni";
const USER_AGENT: &str =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

fn slugify(name: &str) -> String {
    name.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else if c.is_whitespace() || c == '-' || c == '_' {
                '-'
            } else {
                '-'
            }
        })
        .collect::<String>()
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-")
}

fn parse_destination(href: &str) -> (Option<f64>, Option<f64>) {
    // https://www.google.com/maps/dir/?api=1&destination=LAT,LNG
    let Some(dest) = href.split("destination=").nth(1) else {
        return (None, None);
    };
    let dest = dest.split('&').next().unwrap_or(dest);
    let mut parts = dest.split(',');
    let lat = parts.next().and_then(|s| s.parse().ok());
    let lng = parts.next().and_then(|s| s.parse().ok());
    (lat, lng)
}

fn parse_box(
    box_html: &str,
    date: NaiveDate,
    weekday_label: &str,
) -> Option<FarmaciaTurno> {
    let fragment = Html::parse_fragment(box_html);
    let h5_sel = Selector::parse("h5").ok()?;
    let p_sel = Selector::parse("p").ok()?;
    let a_sel = Selector::parse("a.schedaturni").ok()?;

    let name = fragment
        .select(&h5_sel)
        .next()?
        .text()
        .collect::<String>()
        .trim()
        .to_string();
    if name.is_empty() {
        return None;
    }

    let turno_note = fragment
        .select(&p_sel)
        .next()
        .map(|p| p.text().collect::<String>().trim().to_string())
        .filter(|s| !s.is_empty());

    let maps_url = fragment
        .select(&a_sel)
        .next()
        .and_then(|a| a.value().attr("href"))
        .map(|s| s.to_string());
    let (lat, lng) = maps_url
        .as_deref()
        .map(parse_destination)
        .unwrap_or((None, None));

    // Text nodes between h5 and <p> / maps: comune, address, Tel.
    let raw_text = fragment.root_element().text().collect::<Vec<_>>();
    let lines: Vec<String> = raw_text
        .iter()
        .map(|t| t.trim())
        .filter(|t| !t.is_empty())
        .filter(|t| *t != name.as_str())
        .filter(|t| !turno_note.as_ref().is_some_and(|n| t.contains(n.as_str()) || n.contains(*t)))
        .filter(|t| !t.eq_ignore_ascii_case("INDICAZIONI STRADALI"))
        .map(|t| t.to_string())
        .collect();

    let mut comune = String::new();
    let mut address = String::new();
    let mut phone = None;
    for line in &lines {
        if line.starts_with("Tel.") || line.starts_with("Tel ") {
            phone = Some(
                line.trim_start_matches("Tel.")
                    .trim_start_matches("Tel")
                    .trim()
                    .to_string(),
            );
        } else if comune.is_empty() {
            comune = line.clone();
        } else if address.is_empty() {
            address = line.clone();
        }
    }

    let date_str = date.format("%d-%m-%Y").to_string();
    let url = format!(
        "{}?data_da={}#{}",
        BASE_URL,
        date_str,
        slugify(&name)
    );

    Some(FarmaciaTurno {
        name,
        comune,
        address,
        phone,
        turno_note,
        maps_url,
        lat,
        lng,
        province: "TV",
        approx_position: false,
        date,
        weekday_label: weekday_label.to_string(),
        url,
    })
}

/// Fetch pharmacies on duty for `date` from Ordine Farmacisti Treviso.
pub async fn fetch_turni(
    client: &Client,
    date: NaiveDate,
    weekday_label: &str,
) -> Result<Vec<FarmaciaTurno>, Box<dyn std::error::Error>> {
    let date_str = date.format("%d-%m-%Y").to_string();
    let resp = client
        .get(BASE_URL)
        .header(reqwest::header::USER_AGENT, USER_AGENT)
        .query(&[
            ("data_da", date_str.as_str()),
            ("data_a", ""),
            ("localita", ""),
            ("kk_service", "turni_farmacie/elenco-turni-farmacie"),
        ])
        .send()
        .await?
        .error_for_status()?;
    let body = resp.text().await?;
    let document = Html::parse_document(&body);
    let box_sel = Selector::parse(".boxfarmacia")?;

    let mut out = Vec::new();
    for el in document.select(&box_sel) {
        let html = el.html();
        if let Some(item) = parse_box(&html, date, weekday_label) {
            out.push(item);
        }
    }
    Ok(out)
}
