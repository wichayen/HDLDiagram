# คู่มือการใช้งาน Syntax ของ HDLDiagram

HDLDiagram ใช้ภาษาที่ได้แรงบันดาลใจจาก VHDL เพื่อวาด Block Diagram (System / Circuit / FPGA) ใน Obsidian
แนวคิดหลัก: **ประกาศ component → ประกาศ signal → ต่อสาย (port map) → ปรับ layout** แล้วปลั๊กอินจะจัดวางและเดินสายให้อัตโนมัติ

> เอกสารอ้างอิงฉบับเต็ม (ภาษาอังกฤษ): `Obsidian_Plugin_Spec_v0.3.md`

---

## 1. เริ่มต้นใช้งาน

เขียน code block ที่ใช้ภาษา `hdldiagram` ในโน้ต:

````text
```hdldiagram
diagram "ชื่อไดอะแกรม" {
    ...
}
```
````

ตัวอย่างที่เล็กที่สุด:

```hdldiagram
diagram "Hello HDLDiagram" {
    component Sensor is
        port ( data : out std_logic );
    end;

    component MCU is
        port ( din : in std_logic );
    end;

    signal s_data : std_logic;

    begin
        U_SENSOR : Sensor port map ( data => s_data );
        U_MCU    : MCU    port map ( din  => s_data );
    end;
}
```

---

## 2. โครงสร้างไฟล์

```text
diagram "Title" {
    profile: system            // (ไม่บังคับ) system | circuit | fpga

    component ... end;         // ประกาศ component (กี่ตัวก็ได้)
    signal ...;                // ประกาศ signal (กี่บรรทัดก็ได้)

    begin                      // ส่วนสร้าง instance และต่อสาย
        ...
    end;

    layout { ... }             // (ไม่บังคับ) การจัดวาง
}
```

| ส่วน | บังคับไหม | หน้าที่ |
|---|---|---|
| `diagram "..." { }` | บังคับ | ครอบทั้งไดอะแกรม ต้องมีชื่อเป็น string |
| `profile:` | ไม่บังคับ (ค่าเริ่มต้น `system`) | โทนสี/สไตล์ของไดอะแกรม |
| `component` | ตามต้องการ | นิยาม block และ port |
| `signal` | ตามต้องการ | นิยามเส้นสัญญาณและชนิดของมัน |
| `begin ... end;` | ตามต้องการ | วาง instance และต่อ port เข้ากับ signal |
| `layout { }` | ไม่บังคับ | ทิศทาง, สไตล์, ตำแหน่ง, label |

### กฎทั่วไป

- **Keyword ไม่สนตัวพิมพ์เล็ก/ใหญ่** (`BEGIN` = `begin`) แต่ **ชื่อสนตัวพิมพ์** (`U1` ≠ `u1`)
- ปิดทุก scope ด้วย `end;` (ห้ามใช้ `end component;` แบบ VHDL)
- Comment ได้ 2 แบบ: `// ...` และ `-- ...`
- ชื่อใช้ตัวอักษร ตัวเลข `_` และ `-` ได้ (เช่น `axi-dma`, `U_ADC1`)

---

## 3. Component

```text
component ชื่อ is
    port (
        ชื่อport : ทิศทาง ชนิด;
        ชื่อ1, ชื่อ2 : ทิศทาง ชนิด      // ประกาศหลาย port ชนิดเดียวกันในบรรทัดเดียว
    );
end;
```

- **ทิศทาง (direction)**: `in`, `out`, `inout`
- port สุดท้าย **ห้ามมี `;`** ก่อน `)` (เหมือน VHDL)
- component ที่ไม่มี port ก็ได้: `component Logo is end;`
- ใส่ `symbol: <ชื่อ library>` เพื่อแสดง icon ในกล่อง เช่น `symbol: amplifier` (ดูหัวข้อ 7)

ตัวอย่าง:

```text
component FIR_Filter is
    port (
        clk     : in  std_logic;
        reset_n : in  std_logic;
        din     : in  std_logic_vector(11 downto 0);
        dout    : out std_logic_vector(15 downto 0);
        axi     : inout bus
    );
end;
```

ตำแหน่งของ port บน block: `in` อยู่ฝั่งซ้าย, `out` อยู่ฝั่งขวา (เมื่อ direction เป็น left-to-right) ส่วน `inout` จะถูกวางฝั่งที่ใกล้ปลายทางมากกว่า

---

## 4. ชนิดของสัญญาณ (Types)

| ชนิด | ความหมาย | การแสดงผล | หัวลูกศร |
|---|---|---|---|
| `std_logic` | สัญญาณเส้นเดียว | เส้นบาง | ไม่มี (ยกเว้น style simple) |
| `std_logic_vector(a downto b)` | สัญญาณหลายบิต | เส้นหนา + ป้าย `[a:b]` | ไม่มี |
| `bus` | กลุ่มสัญญาณ / interface (AXI, SPI, ...) | เส้นคู่ | **ทั้งสองปลายเสมอ** |
| `flow` *(Proposed)* | การไหลของข้อมูล/หน้าที่แบบทางเดียว | ลูกศรกลวงขนาดใหญ่ | **เฉพาะปลายที่รับ** |

```text
signal clk        : std_logic;
signal adc_data   : std_logic_vector(11 downto 0);   // หรือ (0 to 11)
signal axi_ctrl   : bus;
signal sensor_out : flow;
```

### เลือกใช้ชนิดไหนดี

- สายสัญญาณจริงเส้นเดียว (clock, reset, enable) → `std_logic`
- data หลายบิตที่อยากให้เห็นความกว้าง → `std_logic_vector`
- interface ที่คุยกันสองทาง ไม่สนทิศ (AXI, PCIe, Memory bus) → `bus`
- ลูกศรแสดงทิศการไหลแบบ textbook (Sensor ⇒ MCU ⇒ Display) → `flow`

### กฎการต่อชนิด (Type compatibility)

- port กับ signal ต้องเป็น **ชนิดเดียวกัน** (`bus` ต่อกับ `bus` เท่านั้น, `flow` ต่อกับ `flow` เท่านั้น)
- `std_logic_vector` ต้องมีความกว้างเท่ากัน
- pin อนาล็อกของ library (เช่น `opamp.in_p`) รับ signal ชนิด `std_logic`
- pin vector ของ library ที่ไม่ระบุความกว้าง (เช่น `adc.dout`) รับได้ทุกความกว้าง

---

## 5. Signal

```text
signal ชื่อ : ชนิด;
signal ชื่อ1, ชื่อ2, ชื่อ3 : ชนิด;
```

- ต้องประกาศ signal ก่อนนำไปใช้ใน `port map`
- signal ที่ต่ออยู่กับ **instance เดียว** จะถูกวาดเป็น **terminal (ป้ายรูปห้าเหลี่ยม)** ที่ขอบไดอะแกรม เหมาะกับสัญญาณที่มาจาก/ไปภายนอก เช่น `clk`, `reset_n`

---

## 6. Instance และ Port map

เขียนอยู่ระหว่าง `begin` และ `end;`

```text
ชื่อinstance : ชื่อcomponent port map (
    port1 => signal1,
    port2 => signal2
);
```

- คั่นแต่ละคู่ด้วย `,` (ไม่ใช่ `;`)
- เขียนชื่อ component ต่อจาก `:` ได้เลย (ไม่ต้องมี `component` หรือ `entity`)
- port ไม่จำเป็นต้องต่อทุกตัว แต่ถ้า port `in` ของ component ที่ประกาศเองไม่ถูกต่อ จะได้ warning
- `generic map` ยังไม่รองรับ (แผน Phase 2)

ตัวอย่าง:

```text
begin
    U_ADC : ADC_Ctrl port map ( clk => clk, dout => adc_data );
    U_FIR : FIR_Filter
        port map (
            clk     => clk,
            reset_n => reset_n,
            din     => adc_data,
            dout    => fir_out,
            axi     => axi_ctrl
        );
end;
```

---

## 7. Built-in Component Library

Library ทำหน้าที่ให้ **icon (รูปสัญลักษณ์)** เท่านั้น ทุก component จะแสดงเป็น **กล่องสี่เหลี่ยมที่มี icon อยู่ด้านใน** ใช้ได้ 2 แบบ

### 7.1 ตั้งชื่อ port เอง + ใช้ icon จาก library (แนะนำ)

ประกาศ component ตามปกติ แล้วเพิ่มบรรทัด `symbol:` ตั้งชื่อ จำนวน และทิศทางของ port ได้อิสระ ไม่ต้องจำ port ของ library

```text
component Pre_Amp is
    symbol: amplifier                 -- ยืมแค่ icon
    port (
        mic      : in  std_logic;     -- ชื่อ/จำนวน port ตั้งเอง
        gain     : in  std_logic;
        line_out : out std_logic
    );
end;
```

- ใส่ `symbol:` ก่อนหรือหลัง `port (...)` ก็ได้
- ใช้ชื่อ library (`amplifier`, `filter-lp`, `gate-and`) หรือชื่อสั้น (`and`, `opamp`) ได้
- กลุ่ม System & FPGA (`cpu`, `fpga`, ...) ไม่มี icon จึงใช้กับ `symbol:` ไม่ได้

### 7.2 ใช้ตรง ๆ แบบไม่ประกาศ (ทางลัด)

เขียนชื่อ library ต่อจาก instance ได้เลย แต่ต้องใช้ **ชื่อ port ตามค่าเริ่มต้น** ในตารางด้านล่าง

```text
U_LNA : amplifier port map ( in => rf_in, out => rf_amp );
```

- ไม่จำเป็นต้องต่อครบทุก port (port ที่ไม่ต่อจะแสดงเป็นสีจาง)
- ถ้าชื่อ port ผิด error จะบอกรายชื่อ port ที่มี และแนะนำให้ใช้ `symbol:` แทน
- ถ้าประกาศ component ชื่อซ้ำกับ library ตัวที่ประกาศเองจะถูกใช้แทน (พร้อม warning)
- ชื่อ **signal** ตั้งได้อิสระ ไม่ต้องเหมือนชื่อ port

| กลุ่ม | ชื่อ | Ports |
|---|---|---|
| Logic gates | `gate-and`, `gate-or`, `gate-nand`, `gate-nor`, `gate-xor`, `gate-xnor` | `a`, `b` → `y` |
| | `gate-not`, `gate-buf` | `a` → `y` |
| Sequential / Digital | `dff` | `d`, `clk` → `q` |
| | `mux` | `in0`, `in1`, `sel` → `y` |
| Analog | `opamp`, `comparator` | `in_p`, `in_n` → `out` |
| | `amplifier`, `filter-lp`, `filter-hp`, `filter-bp` | `in` → `out` |
| | `summer` | `a`, `b` → `y` |
| | `switch` | `in`, `ctrl` → `out` |
| Data conversion | `adc` | `ain`, `clk` → `dout` (vector) |
| | `dac` | `din` (vector), `clk` → `aout` |
| RF & timing | `mixer` | `rf`, `lo` → `if` |
| | `oscillator` | → `out` |
| | `antenna` | `rf` (inout) |
| Sensors / Power | `sensor` | → `out` |
| | `battery` | → `vout` |
| | `regulator` | `vin`, `en` → `vout`, `pgood` |
| | `dcdc` | `vin`, `en` → `vout` |
| System & FPGA | `cpu` | `clk`, `reset_n`, `irq`, `data` (bus), `addr` (bus) |
| | `fpga` | `clk`, `reset_n`, `adc_in`, `gpio`/`mem`/`host` (bus) |
| | `memory` | `clk`, `addr` (bus), `data` (bus) |
| | `axi-dma` | `clk`, `reset_n`, `s_axis`, `s_axi_lite`, `m_axi`, `irq` |
| | `pll` | `clk_in`, `reset` → `clk_out0`, `clk_out1`, `locked` |

ตัวอย่าง (Circuit):

```hdldiagram
diagram "Signal chain" {
    profile: circuit
    signal v_in, v_amp, v_filt : std_logic;
    signal clk : std_logic;
    signal code : std_logic_vector(11 downto 0);
    begin
        S1   : sensor     port map ( out => v_in );
        AMP  : amplifier  port map ( in => v_in,  out => v_amp );
        LPF  : filter-lp  port map ( in => v_amp, out => v_filt );
        ADC1 : adc        port map ( ain => v_filt, clk => clk, dout => code );
    end;
}
```

ดูภาพสัญลักษณ์ทั้งหมดได้ที่โน้ต **Component Library**

---

## 8. Layout

```text
layout {
    style: classic              // classic (ค่าเริ่มต้น) | simple
    mode: hybrid                // auto | hybrid (ค่าเริ่มต้น) | manual
    direction: left-to-right    // left-to-right | right-to-left | top-to-bottom | bottom-to-top
    routing: orthogonal         // orthogonal (ค่าเริ่มต้น) | straight | polyline

    U_ADC {
        position: 100, 150      // พิกัด x, y (pixel) หรือ auto
        locked: true
        label: "ADC 12-bit"     // ข้อความที่แสดง (ใช้กับ style: simple)
    }
}
```

| Setting | ค่า | ความหมาย |
|---|---|---|
| `style` | `classic`, `simple` | `classic` = มุมมองวิศวกรรม (ชื่อ instance, ชนิด, ชื่อ port, ป้ายสาย) / `simple` = กล่องมีข้อความกลางกล่องอย่างเดียว แบบ textbook |
| `mode` | `auto`, `hybrid`, `manual` | `auto` ไม่สนใจ `position` / `hybrid`, `manual` ใช้ `position` ที่กำหนด ส่วนที่เหลือจัดอัตโนมัติ |
| `direction` | 4 ทิศ | ทิศการไหลหลักของไดอะแกรม |
| `routing` | `orthogonal`, `straight`, `polyline` | วิธีเดินสาย |

หมายเหตุ:

- การตั้งค่าราย instance ให้เขียน **ชื่อ instance ตามด้วย `{ }`** ได้เลย เช่น `MCU { size: large }` (แบบเดิม `node MCU { ... }` ยังใช้ได้)
- เมื่อมี instance ที่กำหนด `position` สายจะถูกเดินใหม่แบบ orthogonal อย่างง่าย อาจไม่สวยเท่าแบบอัตโนมัติ
- icon ของ library แสดงได้ทุกทิศ และใน `style: simple` จะแสดง icon เหนือ label

### กำหนดตำแหน่งคร่าว ๆ และขนาด *(Proposed)*

ไม่ต้องใส่พิกัด บอกแค่ "ประมาณไหน" แล้วปลั๊กอินจัดสายและระยะห่างให้เอง

```text
layout {
    PRESSURE { row: 1 }                // บนสุดของคอลัมน์
    PSU      { region: bottom-left }   // คอลัมน์แรก ล่างสุด
    USB      { column: 3 }             // คอลัมน์ที่ 3
    MCU      { size: 200, 260 }        // กว้าง, สูง ขั้นต่ำ (pixel)
    LCD      { size: large }           // small | medium | large
}
```

| Setting | ค่า | ความหมาย |
|---|---|---|
| `column` | 1, 2, 3, ... | คอลัมน์ตามทิศการไหล (1 = คอลัมน์แรก) นับจากการจัดอัตโนมัติ |
| `row` | 1, 2, 3, ... | ลำดับภายในคอลัมน์ (1 = บนสุด ในไดอะแกรม left-to-right) |
| `region` | `left`, `center`, `right`, `top`, `middle`, `bottom` หรือคู่ เช่น `top-left`, `bottom-right` | ตำแหน่งบนจอ: `left` = คอลัมน์แรก, `center` = คอลัมน์กลาง, `right` = คอลัมน์สุดท้าย, `top`/`bottom` = บน/ล่างสุดในคอลัมน์ |
| `size` | `W, H` หรือ `small` / `medium` / `large` | ขนาด **ขั้นต่ำ** ถ้ามี port เยอะ กล่องจะขยายเองได้ |

กฎ:

- `column` และ `row` มีผลเหนือส่วนที่ตรงกันของ `region`
- ถ้ามี `position` (ในโหมด hybrid/manual) จะใช้ `position` แทน column/row/region
- `size` ใช้ได้กับทุก block รวมถึง block ที่มี icon
- `region` คิดตามจอ เช่น `left` จะเป็นด้านซ้ายเสมอ แม้ direction เป็น `right-to-left`

ดูตัวอย่างเปรียบเทียบได้ที่โน้ต **Layout Placement**

### Style `simple` *(Proposed)*

- กล่องแสดงเพียง label กลางกล่อง: ใช้ `label` ถ้ากำหนด ไม่งั้นใช้ชื่อ instance โดยแปลง `_` เป็นช่องว่าง (`MOTOR_DRIVE` → "MOTOR DRIVE")
- ไม่แสดงชื่อ port และป้ายชื่อสาย, port ที่ไม่ได้ต่อจะถูกซ่อน
- เส้น `std_logic` จะมีหัวลูกศรเล็กที่ปลาย `in`
- ปลั๊กอินพยายามจัดให้ลูกศรระหว่างกล่องเป็นเส้นตรง

ดูตัวอย่างเต็มได้ที่โน้ต **Simple System Block Diagram**

---

## 9. Profile

| Profile | ใช้กับ |
|---|---|
| `system` | System Block Diagram (ค่าเริ่มต้น) |
| `circuit` | Circuit / Analog Block Diagram |
| `fpga` | FPGA / RTL Block Diagram |

Profile เปลี่ยนเฉพาะโทนสีและการแสดงผล ไม่เปลี่ยนกฎของภาษา

---

## 10. ข้อความ Error / Warning ที่พบบ่อย

ปลั๊กอินแสดงผลตรวจสอบใต้ไดอะแกรม พร้อมบรรทัด/คอลัมน์

| ข้อความ | สาเหตุ | วิธีแก้ |
|---|---|---|
| `HDLDiagram uses 'end;' (not 'end component;')` | ปิด component แบบ VHDL | เปลี่ยนเป็น `end;` |
| `Remove the ';' after the last port declaration.` | มี `;` หลัง port ตัวสุดท้าย | ลบ `;` ก่อน `)` |
| `Signal 'x' is not declared.` | ใช้ signal ที่ไม่ได้ประกาศ | เพิ่ม `signal x : <type>;` |
| `Unknown component 'X'.` | ไม่มี component นี้ทั้งที่ประกาศเองและใน library | ประกาศ component หรือตรวจชื่อ |
| `Component 'X' has no port 'p'.` | ชื่อ port ผิด | ข้อความจะบอกรายชื่อ port ที่มี |
| `Type mismatch on U1.p ...` | ชนิด/ความกว้างไม่ตรงกัน | แก้ชนิดของ signal หรือ port |
| `Port 'p' is mapped more than once` | ต่อ port เดียวกันซ้ำ | ลบคู่ที่ซ้ำ |
| `Signal 'x' has multiple drivers` *(warning)* | มีหลาย `out` ขับ signal เดียว (ยกเว้น `bus`) | ตรวจการต่อสาย |
| `Input port U1.p is not connected.` *(warning)* | port `in` ไม่ได้ต่อ | ต่อสาย หรือปล่อยไว้ถ้าตั้งใจ |
| `Signal 'x' is declared but not connected.` *(warning)* | ประกาศแต่ไม่ได้ใช้ | ลบหรือนำไปต่อ |
| `'generic map' is not supported yet` | ใช้ generic | ยังไม่รองรับ (Phase 2) |
| `Unknown region '...'` | region สะกดผิดหรือซ้ำแกน (เช่น `top-bottom`) | ใช้ `left/center/right` คู่กับ `top/middle/bottom` |
| `Unknown symbol 'x'` | ชื่อใน `symbol:` ไม่มีใน library | ข้อความจะบอกรายชื่อ symbol ที่ใช้ได้ |
| `... has a position; column, row and region are ignored` *(warning)* | ใส่ทั้ง position และ column/row/region | เลือกใช้อย่างใดอย่างหนึ่ง |

---

## 11. ตัวอย่างรวม (System Block Diagram แบบ simple)

```hdldiagram
diagram "Smart Fan" {
    profile: system

    component Temp_Sensor is port ( t : out flow ); end;
    component MCU is port ( temp : in flow; ui : out flow; pwm : out flow ); end;
    component OLED is port ( d : in flow ); end;
    component Fan_Driver is port ( cmd : in flow; m_p, m_n : out std_logic ); end;
    component Fan is port ( p, n : in std_logic ); end;

    signal s_temp, s_ui, s_pwm : flow;
    signal fan_p, fan_n : std_logic;

    begin
        TEMP_SENSOR : Temp_Sensor port map ( t => s_temp );
        CTRL        : MCU         port map ( temp => s_temp, ui => s_ui, pwm => s_pwm );
        DISPLAY     : OLED        port map ( d => s_ui );
        DRIVER      : Fan_Driver  port map ( cmd => s_pwm, m_p => fan_p, m_n => fan_n );
        FAN         : Fan         port map ( p => fan_p, n => fan_n );
    end;

    layout {
        style: simple
        CTRL { label: "ESP32" }
        DRIVER { label: "FAN DRIVER" }
    }
}
```

---

## 12. Cheat sheet

```text
diagram "T" {                                  // เปิดไดอะแกรม
  profile: system | circuit | fpga
  component C is port ( a : in T; b : out T ); end;
  component D is symbol: amplifier; port ( x : in T; y : out T ); end;   // icon จาก library
  signal s : std_logic | std_logic_vector(7 downto 0) | bus | flow;
  begin
    U1 : C port map ( a => s1, b => s2 );      // คั่นด้วย ,
  end;
  layout {
    style: classic | simple
    mode: auto | hybrid | manual
    direction: left-to-right | right-to-left | top-to-bottom | bottom-to-top
    routing: orthogonal | straight | polyline
    U1 { position: 100, 50  locked: true  label: "Text" }
    U2 { column: 2  row: 1  region: top-left  size: 160, 120 | small | medium | large }
  }
}
```
