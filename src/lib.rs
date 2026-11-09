use chrono::NaiveDate;
use rss::{Category, ChannelBuilder, ItemBuilder};

/// Pharmacy on duty for a given day.
#[derive(Debug, Clone)]
pub struct FarmaciaTurno {
    pub name: String,
    pub comune: String,
    pub address: String,
    pub phone: Option<String>,
    pub turno_note: Option<String>,
    pub maps_url: Option<String>,
    pub lat: Option<f64>,
    pub lng: Option<f64>,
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
