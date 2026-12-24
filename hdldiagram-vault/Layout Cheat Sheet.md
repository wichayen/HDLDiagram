# Layout Cheat Sheet

ไดอะแกรมเดียวที่ใช้ setting ของ `layout is` ครบทุกตัว สายน้อย ๆ ดูทีเดียวรู้ว่าแต่ละบรรทัดทำอะไร
คำอธิบายอยู่ในคอมเมนต์ `--` ท้ายแต่ละบรรทัด รายละเอียดเต็มอยู่ใน **คู่มือ Syntax HDLDiagram** หัวข้อ 8

```hdldiagram
diagram "Layout cheat sheet" is
    component Sensor is port ( v : out std_logic ); end component;
    component Amp is
        port ( vin : in std_logic; en : in std_logic; vout : out std_logic );
    end component;
    component MCU is
        port ( ain : in std_logic; clk : in std_logic; led : out std_logic; tx : out std_logic );
    end component;
    component Osc is port ( clk : out std_logic ); end component;
    component LED is port ( on : in std_logic ); end component;

    signal raw, amp_out, clk, led_on, uart_tx, amp_en : std_logic;
begin
    U_SENS : Sensor port map ( v => raw );
    U_AMP  : Amp    port map ( vin => raw, en => amp_en, vout => amp_out );
    U_MCU  : MCU    port map ( ain => amp_out, clk => clk, led => led_on, tx => uart_tx );
    U_OSC  : Osc    port map ( clk => clk );
    U_LED  : LED    port map ( on => led_on );
end diagram;

layout is
    -- ทั้งไดอะแกรม
    style     : simple;           -- simple | classic | schematic | rtl
    direction : left-to-right;    -- left-to-right | right-to-left | top-to-bottom | bottom-to-top
    mode      : hybrid;           -- auto (ไม่สน position) | hybrid | manual
    routing   : orthogonal;       -- orthogonal | straight | polyline

    -- group: กรอบรอบหลาย instance แล้วตั้งค่าด้วยชื่อ group
    group FRONT is U_SENS, U_AMP;
    FRONT ( label => "Analog front end", comment => "group = กรอบมีชื่อ", color => green );

    -- instance
    U_SENS ( label => "Temp\nsensor", size => small );       -- ชื่อที่แสดง (\n ขึ้นบรรทัด), ขนาดสำเร็จรูป
    U_AMP  ( comment => "gain x10", color => yellow );       -- หมายเหตุในกล่อง, สีพื้นโทนอ่อน
    U_AMP.en ( side => bottom );                             -- ย้าย port ไปขอบล่าง
    U_MCU  ( column => 3, size => (160, 120), color => blue ); -- คอลัมน์ที่ 3, ขนาดขั้นต่ำ W x H
    U_OSC  ( column => 2, row => 2, color => purple );       -- คอลัมน์ 2 แถวที่ 2 (ระหว่าง group กับ MCU)
    U_LED  ( region => right, color => red );                -- ตำแหน่งคร่าว ๆ บนจอ

    -- สัญญาณ: สีเส้นโทนเข้ม (เส้น ลูกศร ชื่อ)
    amp_out ( color => red );

    -- ขาเข้า/ออกของไดอะแกรม: ใช้ชื่อสัญญาณ
    uart_tx ( position => (1240, 220) );                     -- วางกล่องชื่อสัญญาณตามพิกัด (ใต้ U_LED)
end layout;
```

| บรรทัด | ทำอะไร |
|---|---|
| `style`, `direction`, `mode`, `routing` | หน้าตา, ทิศการไหล, ใช้ `position` หรือไม่, วิธีเดินสาย |
| `group X is A, B;` + `X ( label, comment, color )` | กรอบรอบหลาย block พร้อมหัวกรอบ หมายเหตุ และสีพื้น |
| `note N is "ข้อความ";` + `N ( position, size, color )` | ข้อความอิสระ (ไม่มีกรอบ, `color` = สีตัวอักษร) วางที่ไหนก็ได้ `\n` = ขึ้นบรรทัดใหม่ |
| `label`, `comment`, `color` | ข้อความในกล่อง: ชื่อ, หมายเหตุ, สีพื้น (`red` `orange` `yellow` `green` `cyan` `blue` `purple` `pink` `gray`) |
| `size` | ขนาดขั้นต่ำ: `small` `medium` `large` หรือ `(W, H)` |
| `column`, `row`, `region` | จัดตำแหน่งแบบหยาบ: คอลัมน์ตามทิศการไหล, ลำดับในคอลัมน์, โซนบนจอ |
| `position` | พิกัดตรง ๆ (pixel) ใช้ได้กับ instance, group และชื่อสัญญาณขาเข้า/ออก |
| `INST.port ( side => ... )` | ย้าย port ไปขอบ `top` `bottom` `left` `right` |
| `ports => declared` | เรียง port ทุกด้านของ block ตามลำดับที่ประกาศใน component (ค่าเริ่มต้น `auto` เรียงตามสายเพื่อลดสายไขว้) |
| `สัญญาณ ( color => ... )` | สีเส้นสัญญาณโทนเข้ม ใช้สีชุดเดียวกับ block |

ลองเปลี่ยน `style` เป็น `classic` / `schematic` / `rtl` หรือ `direction` เป็น `top-to-bottom` แล้วดูว่า setting เดิมยังได้ผลอย่างไร
