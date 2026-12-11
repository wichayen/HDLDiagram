# Built-in component library

Use a name either as `symbol : <name>;` inside your own component (icon only, your own ports) or directly as the component of an instance (then use the ports below). Short icon names also work for `symbol` (e.g. `and`, `opamp`). Unconnected library pins are drawn hollow; library blocks have a filled corner tag.

## Circuit & electronic (icon: yes)

| Name | Function | Ports (in → out) |
|---|---|---|
| `amplifier` | Amplifier / gain stage | `in` → `out` |
| `opamp` | Operational amplifier | `in_p`, `in_n` → `out` |
| `comparator` | Comparator | `in_p`, `in_n` → `out` |
| `filter-lp`, `filter-hp`, `filter-bp` | Low/high/band-pass filter | `in` → `out` |
| `summer` | Summing junction | `a`, `b` → `y` |
| `switch` | Analog switch | `in`, `ctrl` → `out` |
| `mixer` | Frequency mixer | `rf`, `lo` → `if` |
| `oscillator` | Oscillator / clock source | → `out` |
| `antenna` | Antenna | `rf` (inout) |
| `sensor` | Sensor / transducer | → `out` |
| `adc` | ADC | `ain`, `clk` → `dout` (vector, any width) |
| `dac` | DAC | `din` (vector, any width), `clk` → `aout` |
| `battery` | Battery | → `vout` |
| `dcdc` | DC/DC converter | `vin`, `en` → `vout` |
| `regulator` | Linear regulator (LDO) | `vin`, `en` → `vout`, `pgood` |

Analog pins take `std_logic` signals.

## Digital logic (icon: yes)

| Name | Function | Ports (in → out) |
|---|---|---|
| `gate-and`, `gate-or`, `gate-nand`, `gate-nor`, `gate-xor`, `gate-xnor` | 2-input gates | `a`, `b` → `y` |
| `gate-not`, `gate-buf` | Inverter / buffer | `a` → `y` |
| `dff` | D flip-flop | `d`, `clk` → `q` |
| `mux` | 2:1 multiplexer | `in0`, `in1`, `sel` → `y` |

## System & FPGA (no icon: cannot be used as `symbol`)

| Name | Function | Ports |
|---|---|---|
| `cpu` | Processor | `clk`, `reset_n`, `irq`, `data` (bus), `addr` (bus) |
| `fpga` | FPGA device | `clk`, `reset_n`, `adc_in` (vector), `gpio`, `mem`, `host` (bus) |
| `memory` | Memory device | `clk`, `addr` (bus), `data` (bus) |
| `axi-dma` | AXI DMA engine | `clk`, `reset_n`, `s_axis`, `s_axi_lite`, `m_axi` (bus), `irq` |
| `pll` | Phase-locked loop | `clk_in`, `reset` → `clk_out0`, `clk_out1`, `locked` |

If unsure about a port's direction or type, run the checker: a wrong port name produces an error that lists the valid ones.
