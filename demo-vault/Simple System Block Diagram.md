# Simple System Block Diagram — Solar Tracker

A textbook-style **System Block Diagram**: label-only boxes, hollow block arrows for the main data flow, and thin arrows for individual control lines.

It uses two features:

| Feature | Syntax | Effect |
|---|---|---|
| Simple style | `layout is style : simple; end layout;` | Boxes show only a centered label (the instance name, `_` shown as a space). No pins or port names. Thin lines get an arrowhead at the receiving end. |
| Diagram Flow | `signal x : flow;` | Hollow block arrow with **one** arrowhead, from the `out` port to the `in` port |

Use `flow` for one-way functional flow. `bus` stays a two-way Diagram Bus with arrowheads at both ends.

## Solar tracker

```hdldiagram
diagram "Solar Tracker" is
    component Light_Sensor is
        port ( level : out flow );
    end component;

    component Voltage_Sensor is
        port ( level : out flow );
    end component;

    component Microcontroller is
        port (
            light   : in  flow;
            voltage : in  flow;
            display : out flow;
            drive   : out flow
        );
    end component;

    component Display is
        port ( data : in flow );
    end component;

    component Motor_Driver is
        port (
            cmd  : in  flow;
            m1_a : out std_logic;
            m1_b : out std_logic;
            m2_a : out std_logic;
            m2_b : out std_logic
        );
    end component;

    component DC_Motor is
        port ( a, b : in std_logic );
    end component;

    signal ldr_level, batt_level : flow;
    signal lcd_data, motor_cmd   : flow;
    signal m1_a, m1_b, m2_a, m2_b : std_logic;
begin
    LDR            : Light_Sensor    port map ( level => ldr_level );
    VOLTAGE_SENSOR : Voltage_Sensor  port map ( level => batt_level );

    ARDUINO : Microcontroller
        port map (
            light   => ldr_level,
            voltage => batt_level,
            display => lcd_data,
            drive   => motor_cmd
        );

    LCD         : Display       port map ( data => lcd_data );
    MOTOR_DRIVE : Motor_Driver
        port map ( cmd => motor_cmd, m1_a => m1_a, m1_b => m1_b, m2_a => m2_a, m2_b => m2_b );

    M1 : DC_Motor port map ( a => m1_a, b => m1_b );
    M2 : DC_Motor port map ( a => m2_a, b => m2_b );
end diagram;

layout is
    profile : system;
    style : simple;
end layout;
```

## Same structure, classic style

Remove the layout block (or write `style : classic;`) to get the engineering view with instance names, component types and port names. The structure is identical; only the presentation changes.

```hdldiagram
diagram "Solar Tracker (classic)" is
    component Light_Sensor is port ( level : out flow ); end component;
    component Voltage_Sensor is port ( level : out flow ); end component;
    component Microcontroller is
        port ( light : in flow; voltage : in flow; display : out flow; drive : out flow );
    end component;
    component Display is port ( data : in flow ); end component;
    component Motor_Driver is
        port ( cmd : in flow; m1_a, m1_b, m2_a, m2_b : out std_logic );
    end component;
    component DC_Motor is port ( a, b : in std_logic ); end component;

    signal ldr_level, batt_level, lcd_data, motor_cmd : flow;
    signal m1_a, m1_b, m2_a, m2_b : std_logic;
begin
    LDR            : Light_Sensor    port map ( level => ldr_level );
    VOLTAGE_SENSOR : Voltage_Sensor  port map ( level => batt_level );
    ARDUINO        : Microcontroller port map ( light => ldr_level, voltage => batt_level, display => lcd_data, drive => motor_cmd );
    LCD            : Display         port map ( data => lcd_data );
    MOTOR_DRIVE    : Motor_Driver    port map ( cmd => motor_cmd, m1_a => m1_a, m1_b => m1_b, m2_a => m2_a, m2_b => m2_b );
    M1             : DC_Motor        port map ( a => m1_a, b => m1_b );
    M2             : DC_Motor        port map ( a => m2_a, b => m2_b );
end diagram;
```

## Custom labels

Use `label` in the layout block when the display text should differ from the instance name:

```vhdl
layout is
    style : simple;
    ARDUINO ( label => "Arduino Uno" );
end layout;
```
