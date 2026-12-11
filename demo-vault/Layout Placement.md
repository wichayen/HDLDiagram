# Layout Placement — column, row, region, size

Coarse placement hints: say roughly **where** a block goes and **how big** it is, and the automatic layout does the rest (wires, spacing, alignment).

| Setting | Example | Effect |
|---|---|---|
| `column` | `column: 1` | Column along the flow (1 = first). Columns are counted from the automatic layout. |
| `row` | `row: 1` | Order inside its column (1 = top in a left-to-right diagram) |
| `region` | `region: top-right` | Screen region: `left`, `center`, `right`, `top`, `middle`, `bottom` or a pair such as `bottom-left` |
| `size` | `size: 160, 240` or `size: large` | Minimum width, height (`small`, `medium`, `large`). Built-in symbols keep their own size. |

`column` and `row` override the matching part of `region`. A fixed `position` overrides all three.

## Automatic layout (no hints)

```hdldiagram
diagram "Weather Station (auto)" {
    component Sensor is port ( o : out flow ); end;
    component MCU is port ( t, h, p : in flow; disp, radio, log : out flow ); end;
    component Sink is port ( i : in flow ); end;
    signal s_t, s_h, s_p, s_disp, s_radio, s_log : flow;
    begin
        TEMP     : Sensor port map ( o => s_t );
        HUMIDITY : Sensor port map ( o => s_h );
        PRESSURE : Sensor port map ( o => s_p );
        MCU      : MCU    port map ( t => s_t, h => s_h, p => s_p, disp => s_disp, radio => s_radio, log => s_log );
        DISPLAY  : Sink   port map ( i => s_disp );
        LORA     : Sink   port map ( i => s_radio );
        SD_CARD  : Sink   port map ( i => s_log );
    end;
    layout { style: simple }
}
```

## Same diagram with hints

- `PRESSURE` moves to the top of its column (`row: 1`).
- `SD_CARD` moves to the top of the outputs (`region: top`).
- `MCU` gets a wider box (`size: 200, 260`).

```hdldiagram
diagram "Weather Station (hints)" {
    component Sensor is port ( o : out flow ); end;
    component MCU is port ( t, h, p : in flow; disp, radio, log : out flow ); end;
    component Sink is port ( i : in flow ); end;
    signal s_t, s_h, s_p, s_disp, s_radio, s_log : flow;
    begin
        TEMP     : Sensor port map ( o => s_t );
        HUMIDITY : Sensor port map ( o => s_h );
        PRESSURE : Sensor port map ( o => s_p );
        MCU      : MCU    port map ( t => s_t, h => s_h, p => s_p, disp => s_disp, radio => s_radio, log => s_log );
        DISPLAY  : Sink   port map ( i => s_disp );
        LORA     : Sink   port map ( i => s_radio );
        SD_CARD  : Sink   port map ( i => s_log );
    end;
    layout {
        style: simple
        node PRESSURE { row: 1 }
        node SD_CARD  { region: top }
        node MCU      { size: 200, 260 }
    }
}
```

## Moving a block to another column

- `region: bottom-left` keeps the power supply in the first column and moves it below the sensor.
- `SWD` and `USB` are not connected to the rest. `column: 2` / `column: 3` line them up under the MCU and the outputs, and `region: bottom` keeps USB at the bottom.
- Regions join an existing column: `left` = first, `center` = middle, `right` = last.

```hdldiagram
diagram "Columns and regions" {
    profile: system
    component Supply is port ( v : out flow ); end;
    component Sensor is port ( o : out flow ); end;
    component MCU is port ( pwr, s : in flow; a, b : out flow ); end;
    component Sink is port ( i : in flow ); end;
    component Debug is port ( d : inout bus ); end;
    component Bridge is port ( d : inout bus ); end;
    signal s_v, s_s, s_a, s_b : flow;
    signal dbg : bus;
    begin
        PSU    : Supply port map ( v => s_v );
        SENSOR : Sensor port map ( o => s_s );
        MCU    : MCU    port map ( pwr => s_v, s => s_s, a => s_a, b => s_b );
        LCD    : Sink   port map ( i => s_a );
        RELAY  : Sink   port map ( i => s_b );
        SWD    : Debug  port map ( d => dbg );
        USB    : Bridge port map ( d => dbg );
    end;
    layout {
        style: simple
        node PSU { region: bottom-left }
        node USB { column: 3  region: bottom }
        node SWD { column: 2 }
    }
}
```
