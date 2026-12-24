# Layout column และ row

`column` และ `row` ใช้จัดลำดับ block แบบคร่าว ๆ โดยไม่ต้องใส่พิกัด สายและระยะห่างปลั๊กอินจัดให้เอง

| Setting | ค่า | ทำอะไร |
|---|---|---|
| `column =>` | 1, 2, 3, ... | ย้าย block ไปคอลัมน์ที่กำหนด (ซ้าย ↔ ขวา) นับ 1 จากคอลัมน์แรกของการจัดอัตโนมัติ |
| `row =>` | 1, 2, 3, ... | สลับลำดับในคอลัมน์เดียวกัน (บน ↔ ล่าง) 1 = บนสุด |

เขียนใน layout เป็น `ชื่อinstance ( column => 2, row => 1 );` ใส่ตัวเดียวหรือทั้งคู่ก็ได้

ทุกตัวอย่างในโน้ตนี้ใช้วงจรเดียวกัน ต่างกันแค่ layout

---

## 1. จัดอัตโนมัติ (ยังไม่ใส่อะไร)

ปลั๊กอินแบ่งคอลัมน์ตามการต่อสาย: block ที่ไม่มีสายเข้าอยู่คอลัมน์ 1, block ที่รับสายจากคอลัมน์ 1 อยู่คอลัมน์ 2 และต่อไปเรื่อย ๆ

- คอลัมน์ 1: `U_PSU` (ไม่มีสายเข้า), `U_SENSOR`
- คอลัมน์ 2: `U_ADC`
- คอลัมน์ 3: `U_MCU`
- คอลัมน์ 4: `U_RADIO`, `U_LED`

```hdldiagram
diagram "1. Auto" is
    component SENSOR is port ( v : out std_logic ); end component;
    component ADC is port ( a : in std_logic; d : out std_logic_vector(11 downto 0) ); end component;
    component MCU is port ( d : in std_logic_vector(11 downto 0); tx, led : out std_logic ); end component;
    component RADIO is port ( tx : in std_logic ); end component;
    component LED is port ( on : in std_logic ); end component;
    component PSU is port ( pwr : out std_logic ); end component;
    signal v, tx, led, pwr : std_logic;
    signal d : std_logic_vector(11 downto 0);
begin
    U_SENSOR : SENSOR port map ( v => v );
    U_ADC    : ADC    port map ( a => v, d => d );
    U_MCU    : MCU    port map ( d => d, tx => tx, led => led );
    U_RADIO  : RADIO  port map ( tx => tx );
    U_LED    : LED    port map ( on => led );
    U_PSU    : PSU    port map ( pwr => pwr );
end diagram;

layout is
    style : simple;
end layout;
```

---

## 2. `row`: สลับบน ↔ ล่าง ในคอลัมน์เดียวกัน

ให้ `U_LED` ขึ้นไปอยู่บนสุดของคอลัมน์ 4 (เหนือ `U_RADIO`)

```hdldiagram
diagram "2. row" is
    component SENSOR is port ( v : out std_logic ); end component;
    component ADC is port ( a : in std_logic; d : out std_logic_vector(11 downto 0) ); end component;
    component MCU is port ( d : in std_logic_vector(11 downto 0); tx, led : out std_logic ); end component;
    component RADIO is port ( tx : in std_logic ); end component;
    component LED is port ( on : in std_logic ); end component;
    component PSU is port ( pwr : out std_logic ); end component;
    signal v, tx, led, pwr : std_logic;
    signal d : std_logic_vector(11 downto 0);
begin
    U_SENSOR : SENSOR port map ( v => v );
    U_ADC    : ADC    port map ( a => v, d => d );
    U_MCU    : MCU    port map ( d => d, tx => tx, led => led );
    U_RADIO  : RADIO  port map ( tx => tx );
    U_LED    : LED    port map ( on => led );
    U_PSU    : PSU    port map ( pwr => pwr );
end diagram;

layout is
    style : simple;
    U_LED ( row => 1 );
end layout;
```

---

## 3. `column`: ย้ายไปคอลัมน์อื่น (ซ้าย ↔ ขวา)

`U_PSU` อยู่คอลัมน์ 1 เพราะไม่มีสายเข้า ย้ายไปคอลัมน์ 2 ให้อยู่แนวเดียวกับ `U_ADC`

```hdldiagram
diagram "3. column" is
    component SENSOR is port ( v : out std_logic ); end component;
    component ADC is port ( a : in std_logic; d : out std_logic_vector(11 downto 0) ); end component;
    component MCU is port ( d : in std_logic_vector(11 downto 0); tx, led : out std_logic ); end component;
    component RADIO is port ( tx : in std_logic ); end component;
    component LED is port ( on : in std_logic ); end component;
    component PSU is port ( pwr : out std_logic ); end component;
    signal v, tx, led, pwr : std_logic;
    signal d : std_logic_vector(11 downto 0);
begin
    U_SENSOR : SENSOR port map ( v => v );
    U_ADC    : ADC    port map ( a => v, d => d );
    U_MCU    : MCU    port map ( d => d, tx => tx, led => led );
    U_RADIO  : RADIO  port map ( tx => tx );
    U_LED    : LED    port map ( on => led );
    U_PSU    : PSU    port map ( pwr => pwr );
end diagram;

layout is
    style : simple;
    U_PSU ( column => 2 );
end layout;
```

---

## 4. ใช้ทั้งคู่

`U_PSU` คอลัมน์ 2 ลำดับที่ 2 (ใต้ `U_ADC`) และ `U_LED` บนสุดของคอลัมน์

```hdldiagram
diagram "4. column + row" is
    component SENSOR is port ( v : out std_logic ); end component;
    component ADC is port ( a : in std_logic; d : out std_logic_vector(11 downto 0) ); end component;
    component MCU is port ( d : in std_logic_vector(11 downto 0); tx, led : out std_logic ); end component;
    component RADIO is port ( tx : in std_logic ); end component;
    component LED is port ( on : in std_logic ); end component;
    component PSU is port ( pwr : out std_logic ); end component;
    signal v, tx, led, pwr : std_logic;
    signal d : std_logic_vector(11 downto 0);
begin
    U_SENSOR : SENSOR port map ( v => v );
    U_ADC    : ADC    port map ( a => v, d => d );
    U_MCU    : MCU    port map ( d => d, tx => tx, led => led );
    U_RADIO  : RADIO  port map ( tx => tx );
    U_LED    : LED    port map ( on => led );
    U_PSU    : PSU    port map ( pwr => pwr );
end diagram;

layout is
    style : simple;
    U_PSU ( column => 2, row => 2 );
    U_LED ( row => 1 );
end layout;
```

---

## 5. ทิศ `top-to-bottom`

เมื่อไหลจากบนลงล่าง คอลัมน์จะกลายเป็นระดับแนวนอน: `column` = บน ↔ ล่าง, `row` = ซ้าย ↔ ขวา (1 = ซ้ายสุด)

layout เดียวกับข้อ 4: `U_PSU` อยู่ระดับเดียวกับ `U_ADC` ทางขวา และ `U_LED` อยู่ซ้ายของ `U_RADIO`

```hdldiagram
diagram "5. top-to-bottom" is
    component SENSOR is port ( v : out std_logic ); end component;
    component ADC is port ( a : in std_logic; d : out std_logic_vector(11 downto 0) ); end component;
    component MCU is port ( d : in std_logic_vector(11 downto 0); tx, led : out std_logic ); end component;
    component RADIO is port ( tx : in std_logic ); end component;
    component LED is port ( on : in std_logic ); end component;
    component PSU is port ( pwr : out std_logic ); end component;
    signal v, tx, led, pwr : std_logic;
    signal d : std_logic_vector(11 downto 0);
begin
    U_SENSOR : SENSOR port map ( v => v );
    U_ADC    : ADC    port map ( a => v, d => d );
    U_MCU    : MCU    port map ( d => d, tx => tx, led => led );
    U_RADIO  : RADIO  port map ( tx => tx );
    U_LED    : LED    port map ( on => led );
    U_PSU    : PSU    port map ( pwr => pwr );
end diagram;

layout is
    style : simple;
    direction : top-to-bottom;
    U_PSU ( column => 2, row => 2 );
    U_LED ( row => 1 );
end layout;
```

---

## 6. ข้อควรระวัง

เลขคอลัมน์นับจากการจัดอัตโนมัติ ถ้าย้าย block ไปคอลัมน์เดียวกับ block ที่มันต้องอยู่ก่อนหรือหลัง layout จะต้องขยับ block อื่นให้ ตัวอย่างนี้ใส่ `U_PSU` ไว้คอลัมน์ 3 (คอลัมน์ของ `U_MCU`) ผลคือ `U_MCU` ถูกดันไปทางขวา 1 คอลัมน์ และสาย `[11:0]` ยาวขึ้น

```hdldiagram
diagram "6. column ที่ชนกัน" is
    component SENSOR is port ( v : out std_logic ); end component;
    component ADC is port ( a : in std_logic; d : out std_logic_vector(11 downto 0) ); end component;
    component MCU is port ( d : in std_logic_vector(11 downto 0); tx, led : out std_logic ); end component;
    component RADIO is port ( tx : in std_logic ); end component;
    component LED is port ( on : in std_logic ); end component;
    component PSU is port ( pwr : out std_logic ); end component;
    signal v, tx, led, pwr : std_logic;
    signal d : std_logic_vector(11 downto 0);
begin
    U_SENSOR : SENSOR port map ( v => v );
    U_ADC    : ADC    port map ( a => v, d => d );
    U_MCU    : MCU    port map ( d => d, tx => tx, led => led );
    U_RADIO  : RADIO  port map ( tx => tx );
    U_LED    : LED    port map ( on => led );
    U_PSU    : PSU    port map ( pwr => pwr );
end diagram;

layout is
    style : simple;
    U_PSU ( column => 3 );
end layout;
```

ถ้าผลไม่เป็นอย่างที่ต้องการ:

- ลองเลขคอลัมน์อื่น หรือใช้ `row` อย่างเดียว
- ใช้ `region => bottom-left` สำหรับวางคร่าว ๆ ตามจอ
- ใช้ `position => (x, y)` ถ้าต้องการพิกัดเป๊ะ ๆ (หรือลาก block ใน editor)

ดูเพิ่ม: หัวข้อ 8 ใน **คู่มือ Syntax HDLDiagram** และโน้ต **Layout Placement** (มี `region` และ `size`)
