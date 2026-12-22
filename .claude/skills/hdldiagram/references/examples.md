# Validated examples

Each block below passes `scripts/check.mts` with no errors or warnings. Use them as starting points.

## 1. Textbook system flow (style simple, bus arrows out → in)

```hdldiagram
diagram "Smart Fan" is
    component Temp_Sensor is port ( t : out bus ); end component;
    component MCU is port ( temp : in bus; ui : out bus; pwm : out bus ); end component;
    component OLED is port ( d : in bus ); end component;
    component Fan_Driver is port ( cmd : in bus; m_p, m_n : out std_logic ); end component;
    component Fan is port ( p, n : in std_logic ); end component;

    signal s_temp, s_ui, s_pwm;
    signal fan_p, fan_n : std_logic;
begin
    TEMP_SENSOR : Temp_Sensor port map ( t => s_temp );
    CTRL        : MCU         port map ( temp => s_temp, ui => s_ui, pwm => s_pwm );
    DISPLAY     : OLED        port map ( d => s_ui );
    DRIVER      : Fan_Driver  port map ( cmd => s_pwm, m_p => fan_p, m_n => fan_n );
    FAN         : Fan         port map ( p => fan_p, n => fan_n );
end diagram;

layout is
    style : simple;
    CTRL ( label => "ESP32" );
    DRIVER ( label => "FAN DRIVER" );
end layout;
```

## 2. Analog signal chain (library parts used directly, style schematic)

```hdldiagram
diagram "Signal chain" is
    signal v_in, v_amp, v_filt : std_logic;
    signal clk : std_logic;
    signal code : std_logic_vector(11 downto 0);
begin
    S1   : sensor     port map ( out => v_in );
    AMP  : amplifier  port map ( in => v_in,  out => v_amp );
    LPF  : filter-lp  port map ( in => v_amp, out => v_filt );
    ADC1 : adc        port map ( ain => v_filt, clk => clk, dout => code );
end diagram;

layout is
    style : schematic;
end layout;
```

## 3. Own port names with library icons (symbol)

```hdldiagram
diagram "Microphone front end" is
    component Pre_Amp is
        symbol : amplifier;
        port (
            mic      : in  std_logic;
            gain     : in  std_logic;
            line_out : out std_logic
        );
    end component;

    component Anti_Alias is
        symbol : filter-lp;
        port ( x : in std_logic; y : out std_logic );
    end component;

    signal mic_in, gain_sel, pre, filtered : std_logic;
begin
    U_PRE : Pre_Amp    port map ( mic => mic_in, gain => gain_sel, line_out => pre );
    U_AAF : Anti_Alias port map ( x => pre, y => filtered );
end diagram;

layout is
    style : schematic;
end layout;
```

`mic_in`, `gain_sel` and `filtered` touch one instance each, so they are drawn as terminals at the diagram edge.

## 4. FPGA design with two-way buses and layout hints

```hdldiagram
diagram "Video pipeline" is
    component Camera_IF is
        port ( clk : in std_logic; pixels : out std_logic_vector(23 downto 0) );
    end component;

    component Scaler is
        port (
            clk     : in    std_logic;
            din     : in    std_logic_vector(23 downto 0);
            axi_mem : inout bus
        );
    end component;

    component DDR_Ctrl is
        port ( clk : in std_logic; axi : inout bus; host : inout bus );
    end component;

    component CPU is
        port ( clk : in std_logic; mem : inout bus );
    end component;

    signal clk;
    signal pix : std_logic_vector(23 downto 0);
    signal axi_s, axi_c : bus;
begin
    U_CAM : Camera_IF port map ( clk => clk, pixels => pix );
    U_SCL : Scaler    port map ( clk => clk, din => pix, axi_mem => axi_s );
    U_DDR : DDR_Ctrl  port map ( clk => clk, axi => axi_s, host => axi_c );
    U_CPU : CPU       port map ( clk => clk, mem => axi_c );
end diagram;

layout is
    style : rtl;
    U_CPU ( region => bottom-right );
    U_DDR ( size => (180, 140), label => "DDR4 Controller" );
end layout;
```

`clk` is untyped and takes `std_logic` from the ports; the `inout bus` signals get arrowheads at both ends.

## 5. Ports on every side (layout `INST.PORT ( side => ... )`)

```hdldiagram
diagram "Port sides" is
    component Clock_Gen is port ( clk : out std_logic ); end component;
    component Sensor is port ( data : out bus ); end component;
    component MCU is
        port (
            clk, rst_n : in  std_logic;
            din        : in  bus;
            dout       : out bus;
            irq        : out std_logic;
            vdd        : in  std_logic
        );
    end component;
    component Motor_Driver is port ( cmd : in bus ); end component;
    component Int_Ctrl is port ( irq : in std_logic ); end component;
    component Regulator is port ( vout : out std_logic ); end component;

    signal clk, rst_n, irq, vdd : std_logic;
    signal s_data, s_cmd;
begin
    U_CLK  : Clock_Gen    port map ( clk => clk );
    U_SENS : Sensor       port map ( data => s_data );
    U_MCU  : MCU          port map ( clk => clk, rst_n => rst_n, din => s_data, dout => s_cmd, irq => irq, vdd => vdd );
    U_DRV  : Motor_Driver port map ( cmd => s_cmd );
    U_INT  : Int_Ctrl     port map ( irq => irq );
    U_REG  : Regulator    port map ( vout => vdd );
end diagram;

layout is
    style : classic;
    U_MCU.clk   ( side => top );       -- clock and reset on top
    U_MCU.rst_n ( side => top );
    U_MCU.din   ( side => left );      -- left / right: what in / out get anyway
    U_MCU.dout  ( side => right );
    U_MCU.irq   ( side => bottom );    -- interrupt and power at the bottom
    U_MCU.vdd   ( side => bottom );
    U_CLK.clk   ( side => bottom );    -- so the clock wire drops straight in
    U_INT.irq   ( side => top );
    U_REG.vout  ( side => top );
end layout;
```

Ports sit by direction unless the layout block moves them: clock and reset on top of the MCU, interrupt and power at the bottom, and the clock, interrupt and regulator pins turned to face it. `left`/`right` are written here only to show all four values. `rst_n` has one connection, so it is drawn as a terminal.

## 6. Port order as declared (layout `INST ( ports => declared )`)

```hdldiagram
diagram "Port order" is
    component Clock_PLL is
        port (
            inclk                             : in  std_logic;
            c0_25M, c1_50M, c2_40M, c3_100M   : out std_logic;
            locked                            : out std_logic
        );
    end component;
    component Oscillator is port ( clk : out std_logic ); end component;
    component CPU  is port ( clk : in std_logic; rst_n : in std_logic; mem : inout bus; tx : out bus ); end component;
    component DDR  is port ( clk : in std_logic; mem : inout bus ); end component;
    component UART is port ( clk : in std_logic; tx : in bus ); end component;
    component ETH  is port ( clk : in std_logic ); end component;

    signal osc, clk25, clk50, clk40, clk100, pll_locked : std_logic;
    signal mem, tx;
begin
    U_OSC  : Oscillator port map ( clk => osc );
    pll_0  : Clock_PLL  port map ( inclk => osc, c0_25M => clk25, c1_50M => clk50, c2_40M => clk40, c3_100M => clk100, locked => pll_locked );
    U_CPU  : CPU        port map ( clk => clk50, rst_n => pll_locked, mem => mem, tx => tx );
    U_DDR  : DDR        port map ( clk => clk100, mem => mem );
    U_UART : UART       port map ( clk => clk25, tx => tx );
    U_ETH  : ETH        port map ( clk => clk40 );
end diagram;

layout is
    style : classic;
    pll_0 ( ports => declared );   -- c0 .. c3, then locked, top to bottom as declared
end layout;
```

By default the ports on each side follow their wires, to cut crossings: here `pll_0` would read `c0_25M, c2_40M, c1_50M, locked, c3_100M` from the top. `ports => declared` keeps the component's order, `c0_25M` to `c3_100M` then `locked`, as in the IP's datasheet, at the cost of a few crossing wires. Remove the line to see the automatic order.

## 7. Notes (layout `note NAME is "..."`)

```hdldiagram
diagram "Sensor node" is
    component Sensor is port ( data : out bus ); end component;
    component MCU    is port ( sens : in bus; radio : out bus; dbg : out std_logic ); end component;
    component Radio  is port ( tx : in bus ); end component;

    signal sens, radio : bus;
    signal dbg         : std_logic;
begin
    U_SENS  : Sensor port map ( data => sens );
    U_MCU   : MCU    port map ( sens => sens, radio => radio, dbg => dbg );
    U_RADIO : Radio  port map ( tx => radio );
end diagram;

layout is
    style : simple;
    note N_POWER is "Runs from one coin cell\nSleeps between samples";
    N_POWER ( position => (0, -90) );
    note N_TODO is "TODO: add an external flash";   -- no position: below the drawing
    N_TODO  ( color => blue );
    dbg     ( color => gray );
end layout;
```

`note NAME is "text"` draws a free text box; `\n` starts a new line. Give it a `position` to put it anywhere, or leave it out to line the notes up below the drawing. Notes move nothing: blocks keep their place and wires may pass under a note, so put it on empty space. In the editor, drag a note to move it, or add one with **+ Comment** or right-click empty space → *Add note here…*.
