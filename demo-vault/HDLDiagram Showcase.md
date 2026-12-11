# HDLDiagram Showcase

This note demonstrates the **HDLDiagram** Obsidian plugin (prototype v0.1, spec v0.3).
Each diagram below is a fenced `hdldiagram` code block. Switch to **Reading View** (or Live Preview) to see it rendered.

---

## 1. Signal types

HDLDiagram has three connection types (spec §4.3, §7.2):

| Type | Rendering |
|---|---|
| `std_logic` | Thin single line |
| `std_logic_vector(...)` | Thick line + width label |
| `bus` | Double line with arrowheads at **both** ends (Diagram Bus) |

```hdldiagram
diagram "Signal Types" {
    profile: system

    component Source is
        port (
            bit_o : out   std_logic;
            vec_o : out   std_logic_vector(7 downto 0);
            bus_o : inout bus
        );
    end;

    component Sink is
        port (
            bit_i : in    std_logic;
            vec_i : in    std_logic_vector(7 downto 0);
            bus_i : inout bus
        );
    end;

    signal valid    : std_logic;
    signal data     : std_logic_vector(7 downto 0);
    signal sys_bus  : bus;

    begin
        U_SRC : Source
            port map (
                bit_o => valid,
                vec_o => data,
                bus_o => sys_bus
            );

        U_SNK : Sink
            port map (
                bit_i => valid,
                vec_i => data,
                bus_i => sys_bus
            );
    end;
}
```

---

## 2. FPGA FM Receiver (custom components)

The canonical example from the spec. Signals that connect to only one port are drawn as off-diagram connectors.

```hdldiagram
diagram "FPGA FM Receiver" {
    profile: fpga

    component ADC_Interface is
        port (
            adc_clk  : in  std_logic;
            adc_data : out std_logic_vector(11 downto 0)
        );
    end;

    component FIR_Filter is
        port (
            clk      : in  std_logic;
            data_in  : in  std_logic_vector(11 downto 0);
            data_out : out std_logic_vector(15 downto 0)
        );
    end;

    component FM_Demod is
        port (
            clk   : in  std_logic;
            iq_in : in  std_logic_vector(15 downto 0);
            audio : out std_logic_vector(15 downto 0)
        );
    end;

    signal adc_clk  : std_logic;
    signal sys_clk  : std_logic;
    signal adc_data : std_logic_vector(11 downto 0);
    signal fir_data : std_logic_vector(15 downto 0);
    signal audio    : std_logic_vector(15 downto 0);

    begin
        U_ADC : ADC_Interface
            port map (
                adc_clk  => adc_clk,
                adc_data => adc_data
            );

        U_FIR : FIR_Filter
            port map (
                clk      => sys_clk,
                data_in  => adc_data,
                data_out => fir_data
            );

        U_DEMOD : FM_Demod
            port map (
                clk   => sys_clk,
                iq_in => fir_data,
                audio => audio
            );
    end;
}
```

---

## 3. Diagram Bus: CPU and memory

`bus` is a visual type: arrowheads appear at both ends even though `addr` is `out` on the CPU and `in` on the RAM.

```hdldiagram
diagram "CPU and Memory" {
    profile: system

    signal clk      : std_logic;
    signal reset_n  : std_logic;
    signal data_bus : bus;
    signal addr_bus : bus;

    component CPU is
        port (
            clk     : in    std_logic;
            reset_n : in    std_logic;
            data    : inout bus;
            addr    : out   bus
        );
    end;

    component RAM is
        port (
            clk  : in    std_logic;
            data : inout bus;
            addr : in    bus
        );
    end;

    begin
        U_CPU : CPU
            port map (
                clk     => clk,
                reset_n => reset_n,
                data    => data_bus,
                addr    => addr_bus
            );

        U_RAM : RAM
            port map (
                clk  => clk,
                data => data_bus,
                addr => addr_bus
            );
    end;
}
```

---

## 4. Built-in library: FPGA SoC

`pll`, `axi-dma`, `cpu` and `memory` come from the Standard Component Library and need no `component` declaration. Library blocks have a filled corner tag; unused default pins are drawn hollow.

```hdldiagram
diagram "FPGA SoC Data Path" {
    profile: fpga

    component ADC_Bridge is
        port (
            clk      : in  std_logic;
            adc_data : in  std_logic_vector(11 downto 0);
            m_axis   : out bus
        );
    end;

    signal clk_ref    : std_logic;
    signal por        : std_logic;
    signal sys_clk    : std_logic;
    signal pll_locked : std_logic;
    signal dma_irq    : std_logic;
    signal adc_data   : std_logic_vector(11 downto 0);
    signal adc_stream : bus;
    signal ctrl_bus   : bus;
    signal mem_bus    : bus;

    begin
        U_PLL : pll
            port map (
                clk_in   => clk_ref,
                reset    => por,
                clk_out0 => sys_clk,
                locked   => pll_locked
            );

        U_BRIDGE : ADC_Bridge
            port map (
                clk      => sys_clk,
                adc_data => adc_data,
                m_axis   => adc_stream
            );

        U_DMA : axi-dma
            port map (
                clk        => sys_clk,
                reset_n    => pll_locked,
                s_axis     => adc_stream,
                s_axi_lite => ctrl_bus,
                m_axi      => mem_bus,
                irq        => dma_irq
            );

        U_CPU : cpu
            port map (
                clk     => sys_clk,
                reset_n => pll_locked,
                irq     => dma_irq,
                data    => ctrl_bus
            );

        U_MEM : memory
            port map (
                clk  => sys_clk,
                data => mem_bus
            );
    end;
}
```

---

## 5. Digital logic symbols

Gates, a D flip-flop and a multiplexer from the Digital Logic library.

```hdldiagram
diagram "Registered Half Adder" {
    profile: circuit

    signal a, b, clk, sel : std_logic;
    signal sum, carry     : std_logic;
    signal sum_q, y       : std_logic;

    begin
        U_XOR : gate-xor
            port map ( a => a, b => b, y => sum );

        U_AND : gate-and
            port map ( a => a, b => b, y => carry );

        U_REG : dff
            port map ( d => sum, clk => clk, q => sum_q );

        U_MUX : mux
            port map ( in0 => sum_q, in1 => carry, sel => sel, y => y );
    end;
}
```

---

## 6. Analog front-end

Op-amp and ADC symbols from the Circuit & Electronic library, feeding a custom processing block.

```hdldiagram
diagram "Sensor Front-End" {
    profile: circuit

    component Sample_Processor is
        port (
            clk     : in  std_logic;
            samples : in  std_logic_vector(11 downto 0);
            result  : out std_logic_vector(15 downto 0)
        );
    end;

    signal sensor, vref, amp_out : std_logic;
    signal clk                   : std_logic;
    signal samples               : std_logic_vector(11 downto 0);
    signal result                : std_logic_vector(15 downto 0);

    begin
        U_AMP : opamp
            port map ( in_p => sensor, in_n => vref, out => amp_out );

        U_ADC : adc
            port map ( ain => amp_out, clk => clk, dout => samples );

        U_DSP : Sample_Processor
            port map ( clk => clk, samples => samples, result => result );
    end;
}
```

---

## 7. Layout direction: top-to-bottom

```hdldiagram
diagram "IoT Node" {
    profile: system

    component Sensor_Hub is
        port (
            irq : out   std_logic;
            i2c : inout bus
        );
    end;

    component MCU is
        port (
            irq     : in    std_logic;
            i2c     : inout bus;
            spi     : inout bus;
            uart_tx : out   std_logic
        );
    end;

    component Radio is
        port (
            spi : inout bus
        );
    end;

    signal sensor_irq : std_logic;
    signal i2c_bus    : bus;
    signal spi_bus    : bus;
    signal debug_tx   : std_logic;

    begin
        U_SENS : Sensor_Hub
            port map ( irq => sensor_irq, i2c => i2c_bus );

        U_MCU : MCU
            port map ( irq => sensor_irq, i2c => i2c_bus, spi => spi_bus, uart_tx => debug_tx );

        U_RADIO : Radio
            port map ( spi => spi_bus );
    end;

    layout {
        direction: top-to-bottom
    }
}
```

---

## 8. Hybrid layout: explicit, locked positions

Positions in the `layout` block override automatic placement (spec §6). Structure is unchanged; only presentation differs from example 3.

```hdldiagram
diagram "CPU and Memory (manual placement)" {
    profile: system

    component CPU is
        port (
            data : inout bus;
            addr : out   bus
        );
    end;

    component RAM is
        port (
            data : inout bus;
            addr : in    bus
        );
    end;

    signal data_bus : bus;
    signal addr_bus : bus;

    begin
        U_CPU : CPU port map ( data => data_bus, addr => addr_bus );
        U_RAM : RAM port map ( data => data_bus, addr => addr_bus );
    end;

    layout {
        mode: hybrid

        node U_CPU {
            position: 40, 40
            locked: true
        }

        node U_RAM {
            position: 380, 160
            locked: true
        }
    }
}
```

---

## 9. Error reporting

Invalid diagrams never break the note. This block has a deliberate type mismatch, an unknown port and an undeclared signal:

```hdldiagram
diagram "Broken Example" {
    profile: fpga

    component FIR_Filter is
        port (
            clk     : in  std_logic;
            data_in : in  std_logic_vector(11 downto 0)
        );
    end;

    signal clk      : std_logic;
    signal adc_data : std_logic_vector(15 downto 0);

    begin
        U_FIR : FIR_Filter
            port map (
                clk      => clk,
                data_in  => adc_data,
                data_out => fir_data
            );
    end;
}
```

And a syntax error (VHDL's `end component;` is not used in HDLDiagram):

```hdldiagram
diagram "Syntax Error" {
    component Foo is
        port ( a : in std_logic );
    end component;
}
```
