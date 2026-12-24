# Layout Group

`group ชื่อ is A, B, C;` จัด instance ไว้ด้วยกันในกรอบเส้นประมีชื่อ แล้วตั้งค่าทั้งกลุ่มด้วยชื่อ group เหมือน instance

| เขียน | ทำอะไร |
|---|---|
| `group POWER is U_BATT, U_LDO;` | ประกาศกลุ่มและสมาชิก |
| `POWER ( label => "...", comment => "..." );` | หัวกรอบ (ไม่ใส่ = ชื่อ group) และหมายเหตุใต้หัว |
| `POWER ( row => 2 );` / `column` / `region` | ตำแหน่งทั้งกลุ่ม |
| `POWER ( size => (W, H) );` | ขนาดกรอบขั้นต่ำ |
| `POWER ( position => (x, y) );` | จุดเริ่มของกลุ่ม สมาชิกย้ายตาม |
| `U_LDO ( position => (x, y) );` | สมาชิก: นับจากจุดเริ่มของกลุ่ม (relative) |
| `U_LED ( row => 1 );` | สมาชิก: ลำดับภายในกลุ่ม |

ทุกตัวอย่างใช้วงจรเดียวกัน ต่างกันแค่ layout

---

## 1. Group อย่างเดียว

block ในกลุ่มเดียวกันถูกจัดไว้ติดกัน สายที่ออกนอกกลุ่มวิ่งผ่านขอบกรอบ

```hdldiagram
diagram "1. groups" is
    component BATT is port ( vout : out std_logic ); end component;
    component LDO is port ( vin : in std_logic; vout : out std_logic ); end component;
    component TEMP is port ( v : out std_logic ); end component;
    component ADC is port ( a, b : in std_logic; d : out std_logic_vector(11 downto 0) ); end component;
    component MCU is port ( pwr : in std_logic; d : in std_logic_vector(11 downto 0); tx, led : out std_logic ); end component;
    component RADIO is port ( tx : in std_logic ); end component;
    component LED is port ( on : in std_logic ); end component;
    signal vb, v33, t, h, tx, led : std_logic;
    signal d : std_logic_vector(11 downto 0);
begin
    U_BATT  : BATT  port map ( vout => vb );
    U_LDO   : LDO   port map ( vin => vb, vout => v33 );
    U_TEMP  : TEMP  port map ( v => t );
    U_HUM   : TEMP  port map ( v => h );
    U_ADC   : ADC   port map ( a => t, b => h, d => d );
    U_MCU   : MCU   port map ( pwr => v33, d => d, tx => tx, led => led );
    U_RADIO : RADIO port map ( tx => tx );
    U_LED   : LED   port map ( on => led );
end diagram;

layout is
    style : simple;
    group POWER   is U_BATT, U_LDO;
    group SENSING is U_TEMP, U_HUM, U_ADC;
    group OUTPUTS is U_RADIO, U_LED;
end layout;
```

---

## 2. หัวกรอบและหมายเหตุ (`label`, `comment`)

```hdldiagram
diagram "2. label, comment" is
    component BATT is port ( vout : out std_logic ); end component;
    component LDO is port ( vin : in std_logic; vout : out std_logic ); end component;
    component TEMP is port ( v : out std_logic ); end component;
    component ADC is port ( a, b : in std_logic; d : out std_logic_vector(11 downto 0) ); end component;
    component MCU is port ( pwr : in std_logic; d : in std_logic_vector(11 downto 0); tx, led : out std_logic ); end component;
    component RADIO is port ( tx : in std_logic ); end component;
    component LED is port ( on : in std_logic ); end component;
    signal vb, v33, t, h, tx, led : std_logic;
    signal d : std_logic_vector(11 downto 0);
begin
    U_BATT  : BATT  port map ( vout => vb );
    U_LDO   : LDO   port map ( vin => vb, vout => v33 );
    U_TEMP  : TEMP  port map ( v => t );
    U_HUM   : TEMP  port map ( v => h );
    U_ADC   : ADC   port map ( a => t, b => h, d => d );
    U_MCU   : MCU   port map ( pwr => v33, d => d, tx => tx, led => led );
    U_RADIO : RADIO port map ( tx => tx );
    U_LED   : LED   port map ( on => led );
end diagram;

layout is
    style : classic;
    group POWER   is U_BATT, U_LDO;
    group SENSING is U_TEMP, U_HUM, U_ADC;
    group OUTPUTS is U_RADIO, U_LED;
    POWER   ( label => "Power supply" );
    SENSING ( label => "Sensing", comment => "analog front end" );
    OUTPUTS ( label => "Outputs" );
end layout;
```

---

## 3. ลำดับกลุ่มและลำดับในกลุ่ม (`row`)

`SENSING` ขึ้นไปบนสุด (เหนือ `POWER`) และ `U_LED` ขึ้นไปบนสุดใน `OUTPUTS`

```hdldiagram
diagram "3. row" is
    component BATT is port ( vout : out std_logic ); end component;
    component LDO is port ( vin : in std_logic; vout : out std_logic ); end component;
    component TEMP is port ( v : out std_logic ); end component;
    component ADC is port ( a, b : in std_logic; d : out std_logic_vector(11 downto 0) ); end component;
    component MCU is port ( pwr : in std_logic; d : in std_logic_vector(11 downto 0); tx, led : out std_logic ); end component;
    component RADIO is port ( tx : in std_logic ); end component;
    component LED is port ( on : in std_logic ); end component;
    signal vb, v33, t, h, tx, led : std_logic;
    signal d : std_logic_vector(11 downto 0);
begin
    U_BATT  : BATT  port map ( vout => vb );
    U_LDO   : LDO   port map ( vin => vb, vout => v33 );
    U_TEMP  : TEMP  port map ( v => t );
    U_HUM   : TEMP  port map ( v => h );
    U_ADC   : ADC   port map ( a => t, b => h, d => d );
    U_MCU   : MCU   port map ( pwr => v33, d => d, tx => tx, led => led );
    U_RADIO : RADIO port map ( tx => tx );
    U_LED   : LED   port map ( on => led );
end diagram;

layout is
    style : simple;
    group POWER   is U_BATT, U_LDO;
    group SENSING is U_TEMP, U_HUM, U_ADC;
    group OUTPUTS is U_RADIO, U_LED;
    SENSING ( row => 1 );
    U_LED   ( row => 1 );
end layout;
```

---

## 4. วางกลุ่มเอง และวางสมาชิกแบบ relative (`position`)

`POWER` ย้ายไปไว้ด้านล่าง ส่วน `U_LDO` นับพิกัดจากมุมบนซ้ายของ `POWER` ถ้าแก้ `POWER ( position => ... )` ทั้ง 2 block จะย้ายตามโดยไม่ต้องแก้ `U_LDO`

```hdldiagram
diagram "4. position" is
    component BATT is port ( vout : out std_logic ); end component;
    component LDO is port ( vin : in std_logic; vout : out std_logic ); end component;
    component TEMP is port ( v : out std_logic ); end component;
    component ADC is port ( a, b : in std_logic; d : out std_logic_vector(11 downto 0) ); end component;
    component MCU is port ( pwr : in std_logic; d : in std_logic_vector(11 downto 0); tx, led : out std_logic ); end component;
    component RADIO is port ( tx : in std_logic ); end component;
    component LED is port ( on : in std_logic ); end component;
    signal vb, v33, t, h, tx, led : std_logic;
    signal d : std_logic_vector(11 downto 0);
begin
    U_BATT  : BATT  port map ( vout => vb );
    U_LDO   : LDO   port map ( vin => vb, vout => v33 );
    U_TEMP  : TEMP  port map ( v => t );
    U_HUM   : TEMP  port map ( v => h );
    U_ADC   : ADC   port map ( a => t, b => h, d => d );
    U_MCU   : MCU   port map ( pwr => v33, d => d, tx => tx, led => led );
    U_RADIO : RADIO port map ( tx => tx );
    U_LED   : LED   port map ( on => led );
end diagram;

layout is
    style : simple;
    group POWER   is U_BATT, U_LDO;
    group SENSING is U_TEMP, U_HUM, U_ADC;
    group OUTPUTS is U_RADIO, U_LED;
    POWER ( position => (40, 400) );
    U_LDO ( position => (240, 110) );  -- นับจาก POWER
end layout;
```

ใน editor (ปุ่ม Edit): ลากกรอบเพื่อย้ายทั้งกลุ่ม, ลาก block ในกลุ่มเพื่อเขียนพิกัดแบบ relative, ดับเบิลคลิกกรอบเพื่อลบ `position` ของกลุ่ม

---

## 5. ทิศ `top-to-bottom`

```hdldiagram
diagram "5. top-to-bottom" is
    component BATT is port ( vout : out std_logic ); end component;
    component LDO is port ( vin : in std_logic; vout : out std_logic ); end component;
    component TEMP is port ( v : out std_logic ); end component;
    component ADC is port ( a, b : in std_logic; d : out std_logic_vector(11 downto 0) ); end component;
    component MCU is port ( pwr : in std_logic; d : in std_logic_vector(11 downto 0); tx, led : out std_logic ); end component;
    component RADIO is port ( tx : in std_logic ); end component;
    component LED is port ( on : in std_logic ); end component;
    signal vb, v33, t, h, tx, led : std_logic;
    signal d : std_logic_vector(11 downto 0);
begin
    U_BATT  : BATT  port map ( vout => vb );
    U_LDO   : LDO   port map ( vin => vb, vout => v33 );
    U_TEMP  : TEMP  port map ( v => t );
    U_HUM   : TEMP  port map ( v => h );
    U_ADC   : ADC   port map ( a => t, b => h, d => d );
    U_MCU   : MCU   port map ( pwr => v33, d => d, tx => tx, led => led );
    U_RADIO : RADIO port map ( tx => tx );
    U_LED   : LED   port map ( on => led );
end diagram;

layout is
    style : classic;
    direction : top-to-bottom;
    group POWER   is U_BATT, U_LDO;
    group SENSING is U_TEMP, U_HUM, U_ADC;
    group OUTPUTS is U_RADIO, U_LED;
end layout;
```

---

## กฎ

- instance หนึ่งอยู่ได้ 1 group (ใส่ซ้ำจะได้ warning และใช้ group แรก)
- ชื่อ group ห้ามซ้ำกับชื่อ instance หรือ signal (error)
- ยังไม่รองรับ group ซ้อน group
- `mode : auto` ไม่สนใจ `position` ทั้งหมด (กลุ่มยังจัดไว้ด้วยกัน)

ดูเพิ่ม: หัวข้อ 8 ใน **คู่มือ Syntax HDLDiagram** และโน้ต **Layout Column Row**
