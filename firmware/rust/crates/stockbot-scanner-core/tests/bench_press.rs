use stockbot_scanner_core::telemetry::{parse_bench_command, BenchCommand};

#[test]
fn press_takes_a_hold_and_a_period() {
    assert_eq!(
        parse_bench_command("!press 6 40"),
        Some(BenchCommand::Press {
            hold_s: 6,
            every_s: 40
        })
    );
    assert_eq!(
        parse_bench_command("!press off"),
        Some(BenchCommand::Press {
            hold_s: 0,
            every_s: 0
        })
    );
}

#[test]
fn press_refuses_a_hold_that_never_lets_go() {
    assert_eq!(parse_bench_command("!press 40 40"), None);
    assert_eq!(parse_bench_command("!press 0 40"), None);
    assert_eq!(parse_bench_command("!press 6"), None);
    assert_eq!(parse_bench_command("!press 6 40 1"), None);
}

#[test]
fn matrix_rejects_unknown_and_malformed_modes() {
    for mode in 'A'..='F' {
        assert_eq!(
            parse_bench_command(&format!("!matrix {mode}")),
            Some(BenchCommand::Matrix(mode as u8))
        );
    }
    assert_eq!(
        parse_bench_command("!matrix stop"),
        Some(BenchCommand::Matrix(0))
    );
    for line in ["!matrix", "!matrix G", "!matrix AB", "!matrix D 5"] {
        assert_eq!(parse_bench_command(line), None);
    }
}
