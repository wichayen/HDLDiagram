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
| `bus` | Hollow block arrow (Diagram Bus) |

For every type, arrowheads follow the port directions: one at each `in`/`inout` port, none at `out`.

```hdldiagram
diagram "Signal Types" is
    component Source is
        port (
            bit_o : out   std_logic;
            vec_o : out   std_logic_vector(7 downto 0);
            bus_o : inout bus
        );
    end component;

    component Sink is
        port (
            bit_i : in    std_logic;
            vec_i : in    std_logic_vector(7 downto 0);
            bus_i : inout bus
        );
    end component;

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
end diagram;
```

---

## 2. FPGA FM Receiver (custom components)

The canonical example from the spec. Signals that connect to only one port are drawn as off-diagram connectors.

```hdldiagram
diagram "FPGA FM Receiver" is
    component ADC_Interface is
        port (
            adc_clk  : in  std_logic;
            adc_data : out std_logic_vector(11 downto 0)
        );
    end component;

    component FIR_Filter is
        port (
            clk      : in  std_logic;
            data_in  : in  std_logic_vector(11 downto 0);
            data_out : out std_logic_vector(15 downto 0)
        );
    end component;

    component FM_Demod is
        port (
            clk   : in  std_logic;
            iq_in : in  std_logic_vector(15 downto 0);
            audio : out std_logic_vector(15 downto 0)
        );
    end component;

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
end diagram;

layout is
    profile : fpga;
end layout;
```

---

## 3. Diagram Bus: CPU and memory

`bus` is drawn as a hollow block arrow. Arrowheads follow the port directions: `data` is `inout` on both sides (arrowheads at both ends), `addr` is `out` on the CPU and `in` on the RAM (one-way arrow into the RAM).

```hdldiagram
diagram "CPU and Memory" is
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
    end component;

    component RAM is
        port (
            clk  : in    std_logic;
            data : inout bus;
            addr : in    bus
        );
    end component;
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
end diagram;
```

---

## 4. Built-in library: FPGA SoC

`pll`, `axi-dma`, `cpu` and `memory` come from the Standard Component Library and need no `component` declaration. Library blocks have a filled corner tag; unused default pins are drawn hollow.

```hdldiagram
diagram "FPGA SoC Data Path" is
    component ADC_Bridge is
        port (
            clk      : in  std_logic;
            adc_data : in  std_logic_vector(11 downto 0);
            m_axis   : out bus
        );
    end component;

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
end diagram;

layout is
    profile : fpga;
end layout;
```

---

## 5. Digital logic symbols

Gates, a D flip-flop and a multiplexer from the Digital Logic library.

```hdldiagram
diagram "Registered Half Adder" is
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
end diagram;

layout is
    profile : circuit;
end layout;
```

---

## 6. Analog front-end

Op-amp and ADC symbols from the Circuit & Electronic library, feeding a custom processing block.

```hdldiagram
diagram "Sensor Front-End" is
    component Sample_Processor is
        port (
            clk     : in  std_logic;
            samples : in  std_logic_vector(11 downto 0);
            result  : out std_logic_vector(15 downto 0)
        );
    end component;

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
end diagram;

layout is
    profile : circuit;
end layout;
```

---

## 7. Layout direction: top-to-bottom

```hdldiagram
diagram "IoT Node" is
    component Sensor_Hub is
        port (
            irq : out   std_logic;
            i2c : inout bus
        );
    end component;

    component MCU is
        port (
            irq     : in    std_logic;
            i2c     : inout bus;
            spi     : inout bus;
            uart_tx : out   std_logic
        );
    end component;

    component Radio is
        port (
            spi : inout bus
        );
    end component;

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
end diagram;

layout is
    profile : system;
    direction : top-to-bottom;
end layout;
```

---

## 8. Hybrid layout: explicit, locked positions

Positions in the `layout` block override automatic placement (spec §6). Structure is unchanged; only presentation differs from example 3.

```hdldiagram
diagram "CPU and Memory (manual placement)" is
    component CPU is
        port (
            data : inout bus;
            addr : out   bus
        );
    end component;

    component RAM is
        port (
            data : inout bus;
            addr : in    bus
        );
    end component;

    signal data_bus : bus;
    signal addr_bus : bus;
begin
    U_CPU : CPU port map ( data => data_bus, addr => addr_bus );
    U_RAM : RAM port map ( data => data_bus, addr => addr_bus );
end diagram;

layout is
    profile : system;
    mode : hybrid;
    U_CPU ( position => (40, 40), locked => true );
    U_RAM ( position => (380, 160), locked => true );
end layout;
```

---

## 9. Error reporting

Invalid diagrams never break the note: the plugin shows the messages below the block, with line and column.

### Semantic errors

This code has a wrong vector width, an unknown port and an undeclared signal:

```vhdl
diagram "Broken Example" is
    component FIR_Filter is
        port (
            clk     : in  std_logic;
            data_in : in  std_logic_vector(11 downto 0)
        );
    end component;

    signal clk      : std_logic;
    signal adc_data : std_logic_vector(15 downto 0);
begin
    U_FIR : FIR_Filter
        port map (
            clk      => clk,
            data_in  => adc_data,
            data_out => fir_data
        );
end diagram;
```

The plugin reports:

```text
line 15:25 error: Type mismatch on U_FIR.data_in: port is std_logic_vector(11 downto 0)
               but signal 'adc_data' is std_logic_vector(15 downto 0) (vector widths differ (12 vs 16 bits)).
               Or leave the type out (signal adc_data;) to take it from the ports.
line 16:13 error: Component 'FIR_Filter' has no port 'data_out'. Available ports: clk, data_in.
line 16:25 error: Signal 'fir_data' is not declared. Add 'signal fir_data;'.
```

Fixed: matching width, the missing port declared, and the signal declared without a type (it takes the type from the port):

```hdldiagram
diagram "Fixed Example" is
    component FIR_Filter is
        port (
            clk      : in  std_logic;
            data_in  : in  std_logic_vector(11 downto 0);
            data_out : out std_logic_vector(15 downto 0)
        );
    end component;

    signal clk      : std_logic;
    signal adc_data : std_logic_vector(11 downto 0);
    signal fir_data;
begin
    U_FIR : FIR_Filter
        port map (
            clk      => clk,
            data_in  => adc_data,
            data_out => fir_data
        );
end diagram;

layout is
    profile : fpga;
end layout;
```

### Syntax errors

A `;` after the last port, which VHDL does not allow either:

```vhdl
component Foo is
    port ( a : in std_logic; );
end component;
```

The plugin reports `Remove the ';' after the last port declaration.` Fixed:

```vhdl
component Foo is
    port ( a : in std_logic );
end component;
```
