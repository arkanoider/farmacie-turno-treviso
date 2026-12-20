use chrono::NaiveDate;
use rss::{Category, ChannelBuilder, ItemBuilder};
use serde::Serialize;

/// Pharmacy on duty for a given day.
#[derive(Debug, Clone, Serialize)]
pub struct FarmaciaTurno {
    pub name: String,
    pub comune: String,
    pub address: String,
    pub phone: Option<String>,
    pub turno_note: Option<String>,
    pub maps_url: Option<String>,
    pub lat: Option<f64>,
    pub lng: Option<f64>,
    /// Province code: "TV" or "BL".
    pub province: &'static str,
    /// True when `lat`/`lng` are those of the comune, not of the pharmacy.
    pub approx_position: bool,
    pub date: NaiveDate,
    /// "Sabato" or "Domenica"
    pub weekday_label: String,
    /// Canonical item URL / GUID
    pub url: String,
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn item_title(f: &FarmaciaTurno) -> String {
    format!(
        "[{} {}] {}",
        f.weekday_label,
        f.date.format("%d/%m"),
        f.name
    )
}

fn item_description(f: &FarmaciaTurno) -> String {
    let mut parts = Vec::new();
    if !f.comune.is_empty() {
        parts.push(format!("Comune: {}", escape_html(&f.comune)));
    }
    if !f.address.is_empty() {
        parts.push(format!("Indirizzo: {}", escape_html(&f.address)));
    }
    if let Some(ref phone) = f.phone {
        parts.push(format!("Tel: {}", escape_html(phone)));
    }
    if let Some(ref note) = f.turno_note {
        parts.push(format!("Turno: {}", escape_html(note)));
    }
    if let Some(ref maps) = f.maps_url {
        parts.push(format!(
            "<a href=\"{}\">Indicazioni stradali</a>",
            escape_html(maps)
        ));
    }
    if parts.is_empty() {
        format!("Farmacia di turno: {}", escape_html(&f.name))
    } else {
        parts.join("<br/>\n")
    }
}

/// Generate RSS 2.0 feed from pharmacies on duty.
pub fn generate_rss(
    items: &[FarmaciaTurno],
    channel_title: &str,
    channel_link: &str,
    channel_description: &str,
) -> Result<String, Box<dyn std::error::Error>> {
    let mut rss_items = Vec::new();
    for f in items {
        let category = Category {
            name: f.weekday_label.clone(),
            domain: None,
        };
        let guid = rss::Guid {
            value: f.url.clone(),
            permalink: true,
        };
        let pub_date = f
            .date
            .and_hms_opt(6, 0, 0)
            .map(|dt| {
                chrono::DateTime::<chrono::Utc>::from_naive_utc_and_offset(dt, chrono::Utc)
                    .to_rfc2822()
            });

        let mut item_builder = ItemBuilder::default();
        item_builder
            .title(item_title(f))
            .link(f.url.clone())
            .description(item_description(f))
            .guid(guid)
            .categories(vec![category]);
        if let Some(date) = pub_date {
            item_builder.pub_date(date);
        }
        rss_items.push(item_builder.build());
    }

    let channel = ChannelBuilder::default()
        .title(channel_title)
        .link(channel_link)
        .description(channel_description)
        .items(rss_items)
        .build();
    let mut buf = Vec::new();
    channel.write_to(&mut buf)?;
    Ok(String::from_utf8(buf)?)
}

/// Locality as written on the site, cleaned up: "LANZAGO DI SILEA      TV"
/// becomes "LANZAGO DI SILEA".
pub fn clean_locality(raw: &str) -> String {
    let words: Vec<&str> = raw.split_whitespace().collect();
    let words = match words.split_last() {
        Some((last, rest)) if *last == "TV" && !rest.is_empty() => rest,
        _ => &words[..],
    };
    words.join(" ")
}

/// Structured export for the Telegram bot (`docs/data/turni.json`).
#[derive(Debug, Serialize)]
pub struct TurniData<'a> {
    /// When the file was written (RFC 3339).
    pub generated_at: String,
    /// Weekend covered, "YYYY-MM-DD".
    pub saturday: NaiveDate,
    pub sunday: NaiveDate,
    pub farmacie: Vec<TurnoExport<'a>>,
}

#[derive(Debug, Serialize)]
pub struct TurnoExport<'a> {
    #[serde(flatten)]
    pub farmacia: &'a FarmaciaTurno,
    /// `comune` without the padding and the trailing "TV".
    pub locality: String,
}

/// Write the JSON export for the bot.
pub fn write_json(
    path: &str,
    saturday: NaiveDate,
    sunday: NaiveDate,
    items: &[FarmaciaTurno],
) -> Result<(), Box<dyn std::error::Error>> {
    if let Some(dir) = std::path::Path::new(path).parent() {
        std::fs::create_dir_all(dir)?;
    }
    let data = TurniData {
        generated_at: chrono::Local::now().to_rfc3339(),
        saturday,
        sunday,
        farmacie: items
            .iter()
            .map(|f| TurnoExport {
                farmacia: f,
                locality: clean_locality(&f.comune),
            })
            .collect(),
    };
    std::fs::write(path, serde_json::to_string_pretty(&data)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn locality() {
        assert_eq!(clean_locality("LANZAGO DI SILEA                     TV"), "LANZAGO DI SILEA");
        assert_eq!(clean_locality("TREVISO TV"), "TREVISO");
        assert_eq!(clean_locality("TV"), "TV");
        assert_eq!(clean_locality("  ODERZO "), "ODERZO");
    }

    #[test]
    fn json_shape() {
        let f = FarmaciaTurno {
            name: "FARMACIA DEL SILE SNC".into(),
            comune: "LANZAGO DI SILEA                     TV".into(),
            address: "VIA POSTUMIA, 25".into(),
            phone: Some("0422/361232".into()),
            turno_note: Some("LA FARMACIA E' DI TURNO DALLE ORE 08.45 PER 24 ORE".into()),
            maps_url: None,
            lat: Some(45.66),
            lng: Some(12.28),
            province: "TV",
            approx_position: false,
            date: NaiveDate::from_ymd_opt(2026, 12, 19).unwrap(),
            weekday_label: "Sabato".into(),
            url: "https://example.org".into(),
        };
        let path = std::env::temp_dir().join("turni-test.json");
        let path = path.to_str().unwrap();
        let sat = NaiveDate::from_ymd_opt(2026, 12, 19).unwrap();
        write_json(path, sat, sat.succ_opt().unwrap(), &[f]).unwrap();
        let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        assert_eq!(v["saturday"], "2026-12-19");
        assert_eq!(v["sunday"], "2026-12-20");
        let item = &v["farmacie"][0];
        assert_eq!(item["date"], "2026-12-19");
        assert_eq!(item["locality"], "LANZAGO DI SILEA");
        assert_eq!(item["lat"], 45.66);
        assert_eq!(item["name"], "FARMACIA DEL SILE SNC");
        assert_eq!(item["province"], "TV");
        assert_eq!(item["approx_position"], false);
    }
}
