use stockbot_scanner_core::battery::{cell_millivolts, percent};
use stockbot_scanner_core::scan_load::{LoadPlan, LoadRun, LoadStep};
use stockbot_scanner_core::telemetry::{parse_bench_command, BenchCommand};

#[test]
fn the_pin_reads_half_the_cell_voltage() {
    assert_eq!(cell_millivolts(2_000), Some(4_000));
}

#[test]
fn a_reading_that_cannot_be_a_cell_is_unknown() {
    assert_eq!(cell_millivolts(0), None);
    assert_eq!(cell_millivolts(1_200), None);
    assert_eq!(cell_millivolts(2_450), None);
}

#[test]
fn percent_tracks_the_time_left_in_the_measured_run() {
    const RUN_S: i32 = 1_870;
    for (uptime_s, cell_mv) in [
        (59, 3_868),
        (180, 3_790),
        (420, 3_650),
        (600, 3_570),
        (780, 3_460),
        (960, 3_380),
        (1_140, 3_340),
    ] {
        let left = (RUN_S - uptime_s) * 100 / RUN_S;
        let shown = percent(cell_mv);
        assert!(
            (shown - left).abs() <= 5,
            "at {uptime_s} s: {shown}, not {left}"
        );
    }
}

#[test]
fn percent_is_bounded_and_never_rises_as_the_cell_falls() {
    assert_eq!(percent(4_250), 100);
    assert_eq!(percent(3_000), 0);
    let mut last = 0;
    for mv in (2_900..=4_300).step_by(10) {
        assert!(percent(mv) >= last, "falls at {mv}");
        last = percent(mv);
    }
}

#[test]
fn a_load_presses_scans_releases_and_stops_at_its_count() {
    let plan = LoadPlan::new(2, 10, "012345678905").unwrap();
    let mut run = LoadRun::start(plan, 1_000);
    let mut steps = Vec::new();
    for now_ms in (1_000..200_000).step_by(100) {
        if let Some(step) = run.tick(now_ms) {
            steps.push((now_ms, step));
        }
    }
    let scan = || LoadStep::Scan("012345678905".into());
    assert_eq!(
        steps,
        vec![
            (31_000, LoadStep::Press),
            (32_000, scan()),
            (33_000, LoadStep::Release),
            (41_000, LoadStep::Press),
            (42_000, scan()),
            (43_000, LoadStep::Release),
        ]
    );
}

#[test]
fn a_load_is_saved_and_read_back() {
    let plan = LoadPlan::new(100, 18, "012345678905").unwrap();
    assert_eq!(LoadPlan::decode(&plan.encode()), Some(plan));
    assert_eq!(LoadPlan::decode(""), None);
    assert_eq!(LoadPlan::decode("100|18|012345678905|9"), None);
}

#[test]
fn the_console_arms_and_cancels_a_load() {
    assert_eq!(
        parse_bench_command("!load 100 18 012345678905"),
        Some(BenchCommand::Load(LoadPlan::new(100, 18, "012345678905")))
    );
    assert_eq!(
        parse_bench_command("!load off"),
        Some(BenchCommand::Load(None))
    );
    for refused in [
        "!load 0 18 012345678905",
        "!load 100 2 012345678905",
        "!load 100 18 abc",
        "!load 100 18",
        "!load 100 18 012345678905 extra",
    ] {
        assert_eq!(parse_bench_command(refused), None, "{refused}");
    }
}
