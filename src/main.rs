mod belluno;
mod belluno_places;
mod treviso;

use chrono::{Datelike, Duration, Local, NaiveDate, Weekday};
use clap::Parser;
use farmacie_turno_treviso::{generate_rss, write_json};
use std::fs;

#[derive(Parser)]
#[command(about = "Generate RSS feed of Treviso province pharmacies on duty (Saturday + Sunday)")]
struct Args {
    /// Override Saturday date as DD-MM-YYYY (Sunday = Saturday + 1 day)
    #[arg(long, env = "TURNO_DATE")]
    turno_date: Option<String>,
}

/// Saturday and Sunday for the weekend this feed covers.
fn weekend_dates(today: NaiveDate) -> (NaiveDate, NaiveDate) {
    let saturday = match today.weekday() {
        Weekday::Sat => today,
        Weekday::Sun => today - Duration::days(1),
        other => {
            let days_until_sat =
                (Weekday::Sat.num_days_from_monday() + 7 - other.num_days_from_monday()) % 7;
            today + Duration::days(days_until_sat as i64)
        }
    };
    (saturday, saturday + Duration::days(1))
}

fn parse_turno_date(s: &str) -> Result<NaiveDate, Box<dyn std::error::Error>> {
    Ok(NaiveDate::parse_from_str(s, "%d-%m-%Y")?)
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args = Args::parse();
    fs::create_dir_all("docs/feeds")?;

    let (saturday, sunday) = if let Some(ref raw) = args.turno_date {
        let sat = parse_turno_date(raw)?;
        (sat, sat + Duration::days(1))
    } else {
        weekend_dates(Local::now().date_naive())
    };

    println!(
        "Fetching turni for Sabato {} and Domenica {}",
        saturday.format("%d-%m-%Y"),
        sunday.format("%d-%m-%Y")
    );

    let client = reqwest::Client::builder().cookie_store(true).build()?;

    let mut sabato = treviso::fetch_turni(&client, saturday, "Sabato").await?;
    println!("  Sabato: {} farmacie", sabato.len());
    let mut domenica = treviso::fetch_turni(&client, sunday, "Domenica").await?;
    println!("  Domenica: {} farmacie", domenica.len());

    for f in sabato.iter().chain(domenica.iter()) {
        println!(
            "  [{} {}] {} — {}, {}",
            f.weekday_label,
            f.date.format("%d/%m"),
            f.name,
            f.comune,
            f.address
        );
    }

    let mut all = Vec::new();
    all.append(&mut sabato);
    all.append(&mut domenica);

    // Province of Belluno (other site): only in the JSON for the Telegram bot.
    // If it fails, Treviso is still published.
    let mut belluno = Vec::new();
    for (date, label) in [(saturday, "Sabato"), (sunday, "Domenica")] {
        match belluno::fetch_turni(&client, date, label).await {
            Ok(mut items) => {
                println!("  Belluno {label}: {} farmacie", items.len());
                belluno.append(&mut items);
            }
            Err(e) => eprintln!("  Belluno {label}: {e}"),
        }
    }

    let xml = generate_rss(
        &all,
        "Farmacie di turno — Provincia di Treviso",
        "https://ordinefarmacistitreviso.it/per-il-cittadino/elenco-farmacie-e-turni",
        "Farmacie di turno del weekend (sabato e domenica) nella provincia di Treviso.",
    )?;

    let out = "docs/feeds/turni.xml";
    fs::write(out, xml)?;
    println!("Wrote {out} ({} items)", all.len());

    // Structured data for the Telegram bot.
    let json_out = "docs/data/turni.json";
    all.append(&mut belluno);
    write_json(json_out, saturday, sunday, &all)?;
    println!("Wrote {json_out}");
    Ok(())
}
