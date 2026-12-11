# Circuit Block Diagram — Ultrasonic Ranging Front-End

An example **Circuit Block Diagram** (`profile: circuit`) written in HDLDiagram.

A Circuit Block Diagram shows the **functional** hardware chain: which circuit functions exist and how signals flow between them. It is not an electrical schematic, so it has no resistor values or pin numbers.

Most blocks come from the **Circuit & Electronic library** (see [[Component Library]]): `oscillator`, `switch`, `amplifier`, `filter-bp`, `comparator`, `adc`, `battery`, `dcdc`, `regulator`. Only the transducer and the microcontroller are custom `component` declarations.

## Conventions used

| Element | How it is drawn |
|---|---|
| Analog signal or power rail | `std_logic`: a thin line, which here means a functional signal path, not a logic level |
| Sampled data | `std_logic_vector(11 downto 0)`: a thick line with a width label |
| MCU debug interface | `bus` |

## Transmit, receive and power

```hdldiagram
diagram "Ultrasonic Ranging Front-End" {
    profile: circuit

    component Ultrasonic_Transducer is
        port (
            drive : in  std_logic;
            echo  : out std_logic
        );
    end;

    component Microcontroller is
        port (
            pgood       : in    std_logic;
            echo_sync   : in    std_logic;
            samples     : in    std_logic_vector(11 downto 0);
            tx_en       : out   std_logic;
            rx_window   : out   std_logic;
            sample_clk  : out   std_logic;
            debug       : inout bus
        );
    end;

    // Power
    signal vbat, v5, vdd_3v3, pgood, pwr_en : std_logic;
    // Transmit path
    signal osc_40k, tx_burst, tx_drive, tx_en : std_logic;
    // Receive path
    signal echo_raw, lna_out, filt_out, vth : std_logic;
    signal det_raw, rx_window, echo_gated, echo_sync : std_logic;
    signal sample_clk   : std_logic;
    signal echo_samples : std_logic_vector(11 downto 0);
    signal debug_bus    : bus;

    begin
        -- ---------- Power tree ----------
        U_BAT : battery
            port map ( vout => vbat );

        U_BUCK : dcdc
            port map ( vin => vbat, en => pwr_en, vout => v5 );

        U_LDO : regulator
            port map ( vin => v5, en => pwr_en, vout => vdd_3v3, pgood => pgood );

        -- ---------- Transmit path ----------
        U_OSC : oscillator
            port map ( out => osc_40k );

        U_TXSW : switch
            port map ( in => osc_40k, ctrl => tx_en, out => tx_burst );

        U_DRV : amplifier
            port map ( in => tx_burst, out => tx_drive );

        U_XDCR : Ultrasonic_Transducer
            port map ( drive => tx_drive, echo => echo_raw );

        -- ---------- Receive path ----------
        U_LNA : amplifier
            port map ( in => echo_raw, out => lna_out );

        U_BPF : filter-bp
            port map ( in => lna_out, out => filt_out );

        U_DET : comparator
            port map ( in_p => filt_out, in_n => vth, out => det_raw );

        U_GATE : gate-and
            port map ( a => det_raw, b => rx_window, y => echo_gated );

        U_SYNC : dff
            port map ( d => echo_gated, clk => sample_clk, q => echo_sync );

        U_ADC : adc
            port map ( ain => filt_out, clk => sample_clk, dout => echo_samples );

        -- ---------- Control ----------
        U_MCU : Microcontroller
            port map (
                pgood      => pgood,
                echo_sync  => echo_sync,
                samples    => echo_samples,
                tx_en      => tx_en,
                rx_window  => rx_window,
                sample_clk => sample_clk,
                debug      => debug_bus
            );
    end;
}
```

## Reading the diagram

1. **Power:** the battery feeds a buck converter (`U_BUCK`) and then an LDO (`U_LDO`). The LDO's power-good output holds the MCU in reset until the rail is valid. `vdd_3v3` leaves the diagram as an off-diagram connector.
2. **Transmit:** a 40 kHz oscillator is gated by `U_TXSW` (controlled by `tx_en`), amplified by `U_DRV`, and drives the transducer.
3. **Receive:** the echo is amplified (`U_LNA`) and band-pass filtered (`U_BPF`). It then goes two ways:
   - to `U_DET`, which compares it with `vth`; the result is gated by `rx_window` and synchronised by `U_SYNC`.
   - to `U_ADC`, which sends 12-bit samples to the MCU.
