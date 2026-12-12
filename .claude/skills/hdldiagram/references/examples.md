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
