# HDLDiagram Standard Component Library

Built-in components can be instantiated **without** a `component` declaration. Write the library name after the instance name:

```text
U_LNA : amplifier
    port map ( in => rf_in, out => rf_amp );
```

Port names must match the default ports listed below. Library analog pins connect to `std_logic` signals; library vector pins accept any width.

Symbols are drawn for `left-to-right` layouts. Other directions show the same components as labeled blocks.

---

## 1. Circuit & Electronic

| Name | Function | Ports |
|---|---|---|
| `amplifier` | Amplifier / gain stage | `in`, `out` |
| `opamp` | Operational amplifier | `in_p`, `in_n`, `out` |
| `comparator` | Comparator (digital output) | `in_p`, `in_n`, `out` |
| `filter-lp` | Low-pass filter | `in`, `out` |
| `filter-hp` | High-pass filter | `in`, `out` |
| `filter-bp` | Band-pass filter | `in`, `out` |
| `summer` | Summing junction | `a`, `b`, `y` |
| `switch` | Analog switch | `in`, `ctrl`, `out` |
| `mixer` | Frequency mixer | `rf`, `lo`, `if` |
| `oscillator` | Oscillator / clock source | `out` |
| `antenna` | Antenna | `rf` |
| `sensor` | Sensor / transducer | `out` |
| `adc` | Analog-to-digital converter | `ain`, `clk`, `dout` |
| `dac` | Digital-to-analog converter | `din`, `clk`, `aout` |
| `battery` | Battery / power source | `vout` |
| `dcdc` | DC/DC switching converter | `vin`, `en`, `vout` |
| `regulator` | Linear regulator (LDO) | `vin`, `en`, `vout`, `pgood` |

### Analog signal chain

```hdldiagram
diagram "Analog Signal Chain" {
    profile: circuit

    signal stim, hp_out, amp_out, offset, sum_out : std_logic;
    signal mux_en, sw_out, lp_out, vref, trip, clk : std_logic;
    signal codes : std_logic_vector(11 downto 0);
    signal dac_code : std_logic_vector(11 downto 0);

    begin
        U_SNS  : sensor     port map ( out => stim );
        U_HPF  : filter-hp  port map ( in => stim, out => hp_out );
        U_PGA  : amplifier  port map ( in => hp_out, out => amp_out );
        U_DAC  : dac        port map ( din => dac_code, clk => clk, aout => offset );
        U_SUM  : summer     port map ( a => amp_out, b => offset, y => sum_out );
        U_SW   : switch     port map ( in => sum_out, ctrl => mux_en, out => sw_out );
        U_LPF  : filter-lp  port map ( in => sw_out, out => lp_out );
        U_OA   : opamp      port map ( in_p => lp_out, in_n => vref, out => trip );
        U_ADC  : adc        port map ( ain => lp_out, clk => clk, dout => codes );
    end;
}
```

### RF receiver front-end

```hdldiagram
diagram "Superheterodyne Front-End" {
    profile: circuit

    signal rf, rf_filt, rf_amp, lo, if_raw, if_filt, if_amp, vth, carrier : std_logic;

    begin
        U_ANT  : antenna     port map ( rf => rf );
        U_PRE  : filter-bp   port map ( in => rf, out => rf_filt );
        U_LNA  : amplifier   port map ( in => rf_filt, out => rf_amp );
        U_LO   : oscillator  port map ( out => lo );
        U_MIX  : mixer       port map ( rf => rf_amp, lo => lo, if => if_raw );
        U_IFF  : filter-lp   port map ( in => if_raw, out => if_filt );
        U_IFA  : amplifier   port map ( in => if_filt, out => if_amp );
        U_CMP  : comparator  port map ( in_p => if_amp, in_n => vth, out => carrier );
    end;
}
```

### Power tree

```hdldiagram
diagram "Power Tree" {
    profile: circuit

    signal vbat, v5, v3v3, en, pgood : std_logic;

    begin
        U_BAT  : battery    port map ( vout => vbat );
        U_BUCK : dcdc       port map ( vin => vbat, en => en, vout => v5 );
        U_LDO  : regulator  port map ( vin => v5, en => en, vout => v3v3, pgood => pgood );
    end;
}
```

---

## 2. Digital Logic

| Name | Function | Ports |
|---|---|---|
| `gate-and`, `gate-or`, `gate-nand`, `gate-nor`, `gate-xor`, `gate-xnor` | 2-input gates | `a`, `b`, `y` |
| `gate-not`, `gate-buf` | Inverter / buffer | `a`, `y` |
| `dff` | D flip-flop | `d`, `clk`, `q` |
| `mux` | 2:1 multiplexer | `in0`, `in1`, `sel`, `y` |

```hdldiagram
diagram "Logic Gallery" {
    profile: circuit

    signal a, b, clk, sel : std_logic;
    signal n1, n2, n3, n4, n5, n6, n7, n8, q, y : std_logic;

    begin
        U_AND  : gate-and   port map ( a => a, b => b, y => n1 );
        U_OR   : gate-or    port map ( a => a, b => b, y => n2 );
        U_NAND : gate-nand  port map ( a => a, b => b, y => n3 );
        U_NOR  : gate-nor   port map ( a => a, b => b, y => n4 );
        U_XOR  : gate-xor   port map ( a => n1, b => n2, y => n5 );
        U_XNOR : gate-xnor  port map ( a => n3, b => n4, y => n6 );
        U_NOT  : gate-not   port map ( a => n5, y => n7 );
        U_BUF  : gate-buf   port map ( a => n6, y => n8 );
        U_FF   : dff        port map ( d => n7, clk => clk, q => q );
        U_MUX  : mux        port map ( in0 => q, in1 => n8, sel => sel, y => y );
    end;
}
```

---

## 3. System & FPGA

| Name | Function | Ports |
|---|---|---|
| `cpu` | Processor | `clk`, `reset_n`, `irq`, `data` (bus), `addr` (bus) |
| `fpga` | FPGA device | `clk`, `reset_n`, `adc_in` (vector), `gpio`, `mem`, `host` (bus) |
| `memory` | Memory device | `clk`, `addr` (bus), `data` (bus) |
| `axi-dma` | AXI DMA engine | `clk`, `reset_n`, `s_axis`, `s_axi_lite`, `m_axi` (bus), `irq` |
| `pll` | Phase-locked loop | `clk_in`, `reset`, `clk_out0`, `clk_out1`, `locked` |

Library blocks have a filled corner tag. Default pins that are not connected are drawn hollow.

```hdldiagram
diagram "System Gallery" {
    profile: fpga

    signal ref, clk, rst_n, irq : std_logic;
    signal addr, stream, ctrl, mem : bus;

    begin
        U_PLL : pll      port map ( clk_in => ref, clk_out0 => clk, locked => rst_n );
        U_CPU : cpu      port map ( clk => clk, reset_n => rst_n, irq => irq, data => ctrl, addr => addr );
        U_DMA : axi-dma  port map ( clk => clk, reset_n => rst_n, s_axis => stream, s_axi_lite => ctrl, m_axi => mem, irq => irq );
        U_MEM : memory   port map ( clk => clk, addr => addr, data => mem );
    end;
}
```
