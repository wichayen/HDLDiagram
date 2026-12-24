# คู่มือการใช้งาน Syntax ของ HDLDiagram

HDLDiagram ใช้ภาษาที่เขียนเหมือน **VHDL architecture** เพื่อวาด Block Diagram (System / Circuit / FPGA) ใน Obsidian
แนวคิดหลัก: **ประกาศ component และ signal → `begin` ต่อสาย (port map) → `end diagram;` → ปรับ layout (ไม่บังคับ)** แล้วปลั๊กอินจะจัดวางและเดินสายให้อัตโนมัติ

ถ้าเขียน VHDL เป็น จะคุ้นเกือบทั้งหมด: `is ... begin ... end`, `end component;`, `port map ( a => b )`, comment `--`

> เอกสารอ้างอิงฉบับเต็ม (ภาษาอังกฤษ): `Obsidian_Plugin_Spec_v0.3.md`

---

## 0. ติดตั้ง Plugin

HDLDiagram ยังไม่อยู่ใน Community Plugins ของ Obsidian จึงติดตั้งจาก GitHub repository โดยตรง: <https://github.com/wichayen/HDLDiagram>

**สิ่งที่ต้องมี:** Obsidian 1.4 ขึ้นไป (desktop) และ repository ต้องมี **GitHub Release** ที่แนบไฟล์ `main.js`, `manifest.json`, `styles.css`

### 0.1 ผ่าน BRAT (แนะนำ อัปเดตอัตโนมัติ)

BRAT เป็น community plugin สำหรับติดตั้ง plugin ที่ยังไม่อยู่ใน store จาก GitHub

1. **Settings → Community plugins** → ถ้ายังเป็น Restricted mode ให้กด **Turn on community plugins**
2. **Browse** → ค้นหา **BRAT** (Obsidian42 - BRAT) → **Install** → **Enable**
3. `Ctrl+P` → **BRAT: Add a beta plugin for testing**
4. ใส่ `https://github.com/wichayen/HDLDiagram` → **Add Plugin**
5. กลับไปที่ **Community plugins** → เปิดสวิตช์ **HDLDiagram**

อัปเดต: `Ctrl+P` → **BRAT: Check for updates to all beta plugins** (หรือเปิด auto-update ใน settings ของ BRAT)

> ถ้า repository เป็น private ต้องใส่ GitHub personal access token (สิทธิ์อ่าน repo) ใน settings ของ BRAT

### 0.2 ดาวน์โหลดจาก GitHub Release เอง

1. เปิด `https://github.com/wichayen/HDLDiagram/releases` → เลือก release ล่าสุด
2. ดาวน์โหลด `main.js`, `manifest.json`, `styles.css`
3. สร้างโฟลเดอร์ `<vault>/.obsidian/plugins/hdldiagram/` แล้ววางทั้ง 3 ไฟล์ (โฟลเดอร์ `.obsidian` เป็น hidden folder)
4. Reload Obsidian (`Ctrl+P` → "Reload app without saving") → **Settings → Community plugins** → เปิด **HDLDiagram**

อัปเดต: ดาวน์โหลดไฟล์จาก release ใหม่มาทับ แล้ว reload

### 0.3 Build จาก source (สำหรับนักพัฒนา)

ต้องมี Node.js 18 ขึ้นไป

```powershell
git clone https://github.com/wichayen/HDLDiagram.git
```

```powershell
cd HDLDiagram; npm install; npm run build
```

```powershell
node scripts/install-demo.mjs "D:\path\to\MyVault"
```

script จะคัดลอกไฟล์ไปที่ `<vault>/.obsidian/plugins/hdldiagram/` และเปิดใช้งานให้ (ไม่ใส่ path จะติดตั้งลง `hdldiagram-vault` ในโปรเจกต์)

### 0.4 ออก Release ใหม่ (สำหรับเจ้าของ repo)

GitHub Actions (`.github/workflows/release.yml`) จะ test, build และสร้าง Release พร้อมแนบ 3 ไฟล์ให้อัตโนมัติเมื่อ push tag

1. แก้ `"version"` ใน `manifest.json` และ `package.json` ให้ตรงกัน เช่น `0.1.1`
2. commit แล้ว push
3. สร้าง tag ชื่อเดียวกับ version (**ไม่มี** `v` นำหน้า) แล้ว push:

```powershell
git tag 0.1.1
```

```powershell
git push origin 0.1.1
```

workflow จะ commit ไฟล์ชุดเดียวกันลง `.obsidian/plugins/hdldiagram/` บน branch `main` ให้ด้วย (vault ที่ root ของ repo จึงได้ plugin เวอร์ชันล่าสุดเสมอ) ให้ `git pull` หลัง Release เสร็จ

ถ้า tag ไม่ตรงกับ version ใน `manifest.json` workflow จะหยุดและไม่สร้าง Release ดูสถานะได้ที่แท็บ **Actions** ของ repo

### 0.5 ทดสอบว่าใช้ได้

สร้าง code block `hdldiagram` ในโน้ต แล้วเปิด Reading View หรือ Live Preview ถ้าเห็นไดอะแกรมแทนข้อความ แสดงว่าติดตั้งสำเร็จ


### 0.6 ขนาดการแสดงผล (zoom)

**ระหว่างดู:** เอาเมาส์ไปวางบนไดอะแกรม จะมีแถบเครื่องมือที่มุมซ้ายล่าง

| ปุ่ม | ทำอะไร |
|---|---|
| `−` / `+` | ย่อ / ขยายทีละขั้น (25% … 400%) |
| `100%` (ตัวเลข) | แสดงขนาดปัจจุบัน กดเพื่อกลับเป็นขนาดจริง 100% |
| ปุ่ม fit (`|↔|`) | ย่อ/ขยายให้พอดีความกว้างโน้ต และปรับตามเมื่อหน้าต่างเปลี่ยนขนาด |

ค่าที่กดไม่ถูกบันทึก เปิดโน้ตใหม่จะกลับเป็นค่าเริ่มต้น

**ค่าเริ่มต้น:** ถ้าไม่ตั้งอะไรเลยจะเป็น 100% (ขนาดจริง ถ้ากว้างกว่าโน้ตจะเลื่อนแนวนอนได้) ตั้งค่าเริ่มต้นได้ด้วย CSS snippet `hdldiagram.css` (มีใน `.obsidian/snippets/` ของทั้ง demo vault และ vault ที่ root ของ repo และเปิดไว้แล้ว):

```css
body {
    --hdl-zoom: 100;      /* 100 = ขนาดจริง, fit = พอดีความกว้างโน้ต, หรือเปอร์เซ็นต์อื่น เช่น 75, 50 */
}

/* รายโน้ต: ใส่ cssclasses: hdl-50 ใน frontmatter ของโน้ต */
.hdl-50  { --hdl-zoom: 50; }
.hdl-75  { --hdl-zoom: 75; }
.hdl-100 { --hdl-zoom: 100; }
```

ตั้งรายโน้ต:

```yaml
---
cssclasses: hdl-50
---
```

ติดตั้ง snippet ใน vault อื่น: คัดลอก `hdldiagram.css` ไปที่ `<vault>/.obsidian/snippets/` แล้ว **Settings → Appearance → CSS snippets** → กด reload → เปิดสวิตช์ **hdldiagram**

---

## 1. เริ่มต้นใช้งาน

เขียน code block ที่ใช้ภาษา `hdldiagram` ในโน้ต:

````text
```hdldiagram
diagram "ชื่อไดอะแกรม" is
    ...            -- ส่วนประกาศ
begin
    ...            -- ส่วนต่อสาย
end diagram;
```
````

ตัวอย่างที่เล็กที่สุด:

```hdldiagram
diagram "Hello HDLDiagram" is
    component Sensor is
        port ( data : out std_logic );
    end component;

    component MCU is
        port ( din : in std_logic );
    end component;

    signal s_data : std_logic;
begin
    U_SENSOR : Sensor port map ( data => s_data );
    U_MCU    : MCU    port map ( din  => s_data );
end diagram;
```

### 1.1 แก้ไขด้วย editor (ปุ่ม Edit)

เอาเมาส์ไปชี้ที่ diagram จะเห็นปุ่ม **Edit** ในแถบเครื่องมือมุมซ้ายล่าง (ถ้า code มี error และวาดไม่ได้ ปุ่มจะแสดงอยู่มุมขวาของกรอบ error ตลอด ไม่ต้องชี้) กดแล้วจะเปิดหน้าต่าง editor:

- ซ้าย: code พร้อม highlight, autocomplete (`Ctrl+Space`), Insert และปุ่ม Format (กดสลับ expanded ↔ compact)
- **New…** เลือก diagram เปล่าหรือตัวอย่าง (เช่น *Port sides* ที่วาง port ไว้ครบทั้ง บน ล่าง ซ้าย ขวา) มาแทน code ของ block นี้ กด Save แล้วจึงเขียนลงโน้ต
- ขวา: preview สด, ปุ่ม **+ Component**, คลิกขวาที่ block หรือ port เพื่อเพิ่ม/แก้/ลบ port และเปลี่ยนชื่อ, ลากจาก pin ไป pin เพื่อต่อสาย, ลาก block เพื่อย้ายตำแหน่ง
- คลิกขวาที่สาย: *Rename signal…*, *Type…*, เลือกสี, คลิกขวาที่ pin ที่ยังไม่ต่อ: *Connect to a new diagram port…*, คลิกขวาที่ block: *Label…*, *Comment…*, คลิกขวาที่ว่าง: *Add library part here…*, *Diagram title…* และเลือก Style / Direction / Wires ได้จากแถบเหนือรูป
- ปุ่ม **Hide code** (กดอีกครั้งเป็น **Show code**) ซ่อน code ให้เหลือแต่รูป แก้ทุกอย่างจากรูปได้ (ทุกการแก้ยังเขียนลง code เหมือนเดิม) จำค่าไว้ครั้งหน้า ถ้า code มี error จะเปิดช่อง code ให้เอง
- **Save** (`Ctrl+S`) เขียน code กลับเข้า code block ใน note, **Close** ถามก่อนถ้ายังไม่ได้ save, `Ctrl+Z` ย้อนได้

ถ้า note ถูกแก้ที่ block นี้ระหว่างเปิด editor อยู่ Save จะไม่เขียนทับ ให้ copy code ไว้ ปิดแล้วเปิดใหม่ ปุ่ม Edit ใช้ได้เมื่อเปิด note นั้นเอง (ไม่ใช่ note ที่ embed มา)

---

## 2. โครงสร้างไฟล์

```vhdl
diagram "Title" is
    component X is ... end component;  -- ประกาศ component (กี่ตัวก็ได้)
    signal s : std_logic;            -- ประกาศ signal (กี่บรรทัดก็ได้)
begin                                -- ส่วนสร้าง instance และต่อสาย
    U1 : X port map ( ... );
end diagram;

layout is                            -- (ไม่บังคับ) การจัดวาง
    style   : simple;                -- classic (ค่าเริ่มต้น) | simple | schematic | rtl
    U1 ( row => 1 );
end layout;
```

| ส่วน | บังคับไหม | หน้าที่ |
|---|---|---|
| `diagram "..." is` | บังคับ | เปิดไดอะแกรม (เหมือน `architecture ... is`) ชื่อเป็น string หรือ identifier ก็ได้ |
| ส่วนประกาศ (ก่อน `begin`) | — | `component`, `signal` |
| `begin ... end diagram;` | บังคับ | วาง instance และต่อ port เข้ากับ signal |
| `layout is ... end layout;` | ไม่บังคับ | อยู่หลัง `end diagram;` (หรือในส่วนประกาศก็ได้) กำหนดสไตล์ ทิศทาง ตำแหน่ง label (ไม่ใส่ = style `classic`) |

### กฎทั่วไป

- **Keyword ไม่สนตัวพิมพ์เล็ก/ใหญ่** (`BEGIN` = `begin`) แต่ **ชื่อสนตัวพิมพ์** (`U1` ≠ `u1`)
- ปิด scope แบบ VHDL: `end component;`, `end diagram;`, `end layout;` (จะเขียนแค่ `end;` หรือใส่ชื่อต่อท้ายแบบ `end component Foo;` ก็ได้)
- ทุกประโยคปิดด้วย `;`
- Comment ได้ 2 แบบ: `-- ...` (แบบ VHDL) และ `// ...`
- ชื่อใช้ตัวอักษร ตัวเลข `_` และ `-` ได้ (เช่น `axi-dma`, `U_ADC1`) ตัวอักษรเป็นภาษาไทยหรือญี่ปุ่นก็ได้ เช่น `ตัวกรอง`, `センサー1`, `U_เซนเซอร์` (ขึ้นต้นด้วยตัวอักษรหรือ `_`)

---

## 3. Component

```vhdl
component ชื่อ is
    symbol : amplifier;              -- (ไม่บังคับ) icon จาก library
    port (
        ชื่อport : ทิศทาง ชนิด;
        ชื่อ1, ชื่อ2 : ทิศทาง ชนิด      -- ประกาศหลาย port ชนิดเดียวกันในบรรทัดเดียว
    );
end component;
```

- **ทิศทาง (direction)**: `in`, `out`, `inout`
- port สุดท้าย **ห้ามมี `;`** ก่อน `)` (เหมือน VHDL)
- `is` หลังชื่อ component ใส่หรือไม่ใส่ก็ได้ (เหมือน VHDL)
- component ที่ไม่มี port ก็ได้: `component Logo is end component;`
- `symbol : <ชื่อ library>;` แสดง icon ในกล่อง (ดูหัวข้อ 7)

ตัวอย่าง:

```vhdl
component FIR_Filter is
    port (
        clk     : in  std_logic;
        reset_n : in  std_logic;
        din     : in  std_logic_vector(11 downto 0);
        dout    : out std_logic_vector(15 downto 0);
        axi     : inout bus
    );
end component;
```

ตำแหน่งของ port บน block: `in` อยู่ฝั่งซ้าย, `out` อยู่ฝั่งขวา (เมื่อ direction เป็น left-to-right) ส่วน `inout` จะถูกวางฝั่งที่ใกล้ปลายทางมากกว่า

---

## 4. ชนิดของสัญญาณ (Types)

| ชนิด | ความหมาย | การแสดงผล |
|---|---|---|
| `std_logic` | สัญญาณเส้นเดียว | เส้นบาง |
| `std_logic_vector(a downto b)` | สัญญาณหลายบิต | เส้นหนา + ป้าย `[a:b]` |
| `bus` | กลุ่มสัญญาณ / interface / การไหลของข้อมูล | ลูกศรกลวงขนาดใหญ่ |
| `any` (ใช้กับ port เท่านั้น) | ไม่ระบุชนิด ต่อกับ signal ได้ทุกชนิด | วาดตามชนิดของ signal ที่ต่อ |

```vhdl
signal clk        : std_logic;
signal adc_data   : std_logic_vector(11 downto 0);   -- หรือ (0 to 11)
signal axi_ctrl   : bus;
signal sensor_out;                                  -- ไม่ใส่ชนิด: ใช้ชนิดจาก port
```

port ที่ไม่ระบุชนิด เขียน `any` หรือไม่ใส่ชนิดเลยก็ได้:

```vhdl
port ( ctrl : in any;      -- เขียนชัดว่า any
       link : inout );     -- ไม่ใส่ชนิด = any
```

**หัวลูกศรมาจาก port** ใช้กฎเดียวกันทุกชนิด (`std_logic`, `std_logic_vector`, `bus`) ไม่ต้องกำหนดเพิ่ม: มีหัวลูกศรที่ port `in` / `inout` ไม่มีที่ `out`

| port ต้นทาง → ปลายทาง | ผลลัพธ์ |
|---|---|
| `out` → `in` | ลูกศรทางเดียว ⇒ (แบบ textbook: Sensor ⇒ MCU) |
| `inout` ↔ `inout` | หัวลูกศรทั้งสองปลาย ⇔ (เช่น AXI, Memory bus, I2C) |
| `out` → หลาย `in` | แตกสาย มีหัวลูกศรที่ทุกปลายที่รับ |

port ที่เป็น `bus` ในกล่องจะเว้นห่างกันมากกว่า port อื่นให้เอง (34 px แทน 22 px) และเส้น bus ที่วิ่งขนานกันจะห่างกันราว 28 px หัวลูกศรจึงไม่ทับกัน ไม่ต้องเพิ่ม port หลอกหรือตั้งค่าระยะห่างเอง สัญญาณที่ต่อไปหลาย block จะวาดเป็นเส้นหลักเส้นเดียวแล้วแตกกิ่ง (มีจุดต่อ) ทั้งแบบวางอัตโนมัติและแบบกำหนด `position` เอง ลำดับการประกาศ instance จึงไม่ทำให้เส้นไขว้กัน

### เลือกใช้ชนิดไหนดี

- สายสัญญาณจริงเส้นเดียว (clock, reset, enable) → `std_logic`
- data หลายบิตที่อยากให้เห็นความกว้าง → `std_logic_vector`
- interface ที่คุยกันสองทาง (AXI, PCIe, Memory bus) → `bus` กับ port `inout`
- ลูกศรแสดงทิศการไหลแบบ textbook (Sensor ⇒ MCU ⇒ Display) → `bus` กับ port `out` → `in`

### กฎการต่อชนิด (Type compatibility)

- port กับ signal ต้องเป็น **ชนิดเดียวกัน** (`bus` ต่อกับ `bus` เท่านั้น) ยกเว้น port `any` ที่ต่อได้ทุกชนิด
- signal ที่ไม่ใส่ชนิดจะใช้ชนิดของ **port แรกที่ระบุชนิด** (port `any` ไม่นับ ถ้าต่อกับ `any` อย่างเดียวจะเป็น `std_logic`) ถ้า port อื่นชนิดไม่ตรงจะได้ error
- `std_logic_vector` ต้องมีความกว้างเท่ากัน
- pin อนาล็อกของ library (เช่น `opamp.in_p`) รับ signal ชนิด `std_logic`
- pin vector ของ library ที่ไม่ระบุความกว้าง (เช่น `adc.dout`) รับได้ทุกความกว้าง

---

## 5. Signal

```vhdl
signal ชื่อ : ชนิด;
signal ชื่อ1, ชื่อ2, ชื่อ3 : ชนิด;
signal ชื่อ;                     -- ไม่ใส่ชนิด: ใช้ชนิดจาก port ที่ต่อ
```

- ไม่ใส่ชนิดได้เสมอ ชนิดจะมาจาก port (ถ้าไม่ได้ต่อกับ port ใดเลยจะเป็น `std_logic`)
- ประกาศในส่วนประกาศ (ก่อน `begin`) แล้วนำไปใช้ใน `port map`
- signal ที่ต่ออยู่กับ **instance เดียว** จะถูกวาดเป็น **terminal (ป้ายรูปห้าเหลี่ยม)** ที่ขอบไดอะแกรม เหมาะกับสัญญาณที่มาจาก/ไปภายนอก เช่น `clk`, `reset_n`

---

## 6. Instance และ Port map

เขียนอยู่ระหว่าง `begin` และ `end diagram;`

```vhdl
ชื่อinstance : ชื่อcomponent port map (
    port1 => signal1,
    port2 => signal2
);
```

- คั่นแต่ละคู่ด้วย `,` (ไม่ใช่ `;`)
- เขียนชื่อ component ต่อจาก `:` ได้เลย หรือใส่ `component` นำหน้าแบบ VHDL ก็ได้: `U1 : component FIR_Filter port map (...);`
- port ไม่จำเป็นต้องต่อทุกตัว แต่ถ้า port `in` ของ component ที่ประกาศเองไม่ถูกต่อ จะได้ warning
- `generic map` ยังไม่รองรับ (แผน Phase 2)

ตัวอย่าง:

```vhdl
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
end diagram;
```

---

## 7. Built-in Component Library

Library ทำหน้าที่ให้ **icon (รูปสัญลักษณ์)** เท่านั้น ทุก component จะแสดงเป็น **กล่องสี่เหลี่ยมที่มี icon อยู่ด้านใน** ใช้ได้ 2 แบบ

### 7.1 ตั้งชื่อ port เอง + ใช้ icon จาก library (แนะนำ)

ประกาศ component ตามปกติ แล้วเพิ่มบรรทัด `symbol : <ชื่อ>;` ตั้งชื่อ จำนวน และทิศทางของ port ได้อิสระ ไม่ต้องจำ port ของ library

```vhdl
component Pre_Amp is
    symbol : amplifier;               -- ยืมแค่ icon
    port (
        mic      : in  std_logic;     -- ชื่อ/จำนวน port ตั้งเอง
        gain     : in  std_logic;
        line_out : out std_logic
    );
end component;
```

- ใส่ `symbol` ก่อนหรือหลัง `port (...)` ก็ได้
- ใช้ชื่อ library (`amplifier`, `filter-lp`, `gate-and`) หรือชื่อสั้น (`and`, `opamp`) ได้
- กลุ่ม System & FPGA (`cpu`, `fpga`, ...) ไม่มี icon จึงใช้กับ `symbol` ไม่ได้

### 7.2 ใช้ตรง ๆ แบบไม่ประกาศ (ทางลัด)

เขียนชื่อ library ต่อจาก instance ได้เลย แต่ต้องใช้ **ชื่อ port ตามค่าเริ่มต้น** ของ library ดูชื่อ port ได้จากโน้ต **Component Library** (ทุกตัววาดพร้อมชื่อ port) หรือจากข้อความ error เมื่อใส่ชื่อผิด

```vhdl
U_LNA : amplifier port map ( in => rf_in, out => rf_amp );
```

- ไม่จำเป็นต้องต่อครบทุก port (port ที่ไม่ต่อจะแสดงเป็นสีจาง)
- ถ้าชื่อ port ผิด error จะบอกรายชื่อ port ที่มี และแนะนำให้ใช้ `symbol` แทน
- ถ้าประกาศ component ชื่อซ้ำกับ library ตัวที่ประกาศเองจะถูกใช้แทน (พร้อม warning)
- ชื่อ **signal** ตั้งได้อิสระ ไม่ต้องเหมือนชื่อ port

| กลุ่ม | ชื่อ |
|---|---|
| Logic gates | `gate-and`, `gate-or`, `gate-nand`, `gate-nor`, `gate-xor`, `gate-xnor`, `gate-not`, `gate-buf` |
| Sequential / Digital | `dff`, `mux` |
| Analog | `opamp`, `comparator`, `amplifier`, `filter-lp`, `filter-hp`, `filter-bp`, `summer`, `switch` |
| Data conversion | `adc`, `dac` |
| RF & timing | `mixer`, `oscillator`, `antenna` |
| Sensors / Power | `sensor`, `battery`, `regulator`, `dcdc` |
| System & FPGA | `cpu`, `fpga`, `memory`, `axi-dma`, `pll` (ไม่มี icon) |

ตัวอย่าง (Circuit):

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

ดูภาพสัญลักษณ์ทั้งหมดได้ที่โน้ต **Component Library**

---

## 8. Layout

เขียนต่อจาก `end diagram;` (หรือในส่วนประกาศก่อน `begin` ก็ได้) มี 3 แบบในบล็อกเดียวกัน:

- **ค่าของทั้งไดอะแกรม**: `ชื่อ : ค่า;`
- **ค่าราย instance**: `ชื่อinstance ( ชื่อ => ค่า, ... );` (เขียนเหมือน port map)
- **ค่าราย port**: `ชื่อinstance.ชื่อport ( side => ค่า );`

อยากดูทุก setting ในรูปเดียว: เปิดโน้ต **Layout Cheat Sheet** (ไดอะแกรมเล็ก ๆ ที่ใช้ทุกค่าในตารางนี้ พร้อมคอมเมนต์ทุกบรรทัด)

#### สรุป setting ทั้งหมด

| ระดับ | Setting | ค่า | ค่าเริ่มต้น | ความหมาย |
|---|---|---|---|---|
| ไดอะแกรม | `style :` | `classic`, `simple`, `schematic`, `rtl` | `classic` | หน้าตาของไดอะแกรม (หัวข้อ 9) |
| ไดอะแกรม | `mode :` | `auto`, `hybrid`, `manual` | `hybrid` | `auto` ไม่สนใจ `position`, `hybrid`/`manual` ใช้ `position` ที่กำหนด |
| ไดอะแกรม | `direction :` | `left-to-right`, `right-to-left`, `top-to-bottom`, `bottom-to-top` | `left-to-right` | ทิศการไหลหลัก |
| ไดอะแกรม | `routing :` | `orthogonal`, `straight`, `polyline` | `orthogonal` | วิธีเดินสาย |
| instance | `column =>` | `1`, `2`, `3`, ... | อัตโนมัติ | คอลัมน์ตามทิศการไหล |
| instance | `row =>` | `1`, `2`, `3`, ... | อัตโนมัติ | ลำดับภายในคอลัมน์ |
| instance | `region =>` | `left`, `center`, `right`, `top`, `middle`, `bottom`, `top-left`, ... | อัตโนมัติ | ตำแหน่งคร่าว ๆ บนจอ |
| instance | `size =>` | `(W, H)`, `small`, `medium`, `large` | พอดีเนื้อหา | ขนาดขั้นต่ำของกล่อง |
| instance | `position =>` | `(x, y)`, `auto` | `auto` | พิกัดมุมบนซ้าย (pixel) ใช้ใน mode `hybrid`/`manual` |
| instance | `locked =>` | `true`, `false` | `false` | สำรองไว้: อ่านค่าได้ แต่ตอนนี้ยังไม่มีผลกับการวาดหรือการลากใน editor |
| instance | `ports =>` | `auto`, `declared` | `auto` | ลำดับ port ในแต่ละด้าน: `auto` เรียงตามสายที่ต่อเพื่อลดสายไขว้, `declared` เรียงตามที่ประกาศใน component เช่น `pll_0 ( ports => declared );` |
| instance | `label =>` | `"ข้อความ"` (`\n` ขึ้นบรรทัดใหม่) | ชื่อ instance | ชื่อที่แสดงในกล่อง: simple กลางกล่อง, style อื่นที่หัว block |
| instance | `comment =>` | `"ข้อความ"` (`\n` ขึ้นบรรทัดใหม่) | ไม่มี | หมายเหตุในกล่อง: ตัวเอียงใต้หัว block, simple เป็น `Note: ...` |
| instance | `color =>` | `red`, `orange`, `yellow`, `green`, `cyan`, `blue`, `purple`, `pink`, `gray` | สีพื้นปกติ | สีพื้นกล่องโทนอ่อน (dark mode เป็นโทนเข้มหม่น) |
| ขาเข้า/ออกของ diagram | `position =>` | `(x, y)` | ข้าง port ที่ต่อ | ตำแหน่งกล่องชื่อสัญญาณที่ขอบ (ใช้ชื่อสัญญาณแทนชื่อ instance) |
| signal | `color =>` | สีเดียวกับ instance | สีเส้นปกติ | สีเส้นสัญญาณโทนเข้ม: เส้น หัวลูกศร จุดต่อ ชื่อสัญญาณ และกล่องขาเข้า/ออก เช่น `pre ( color => red );` (dark mode เป็นโทนสว่างขึ้นให้อ่านง่าย) |
| port | `side =>` | `top`, `bottom`, `left`, `right` | ตามทิศของ port | ย้าย port ไปขอบที่กำหนด |
| group | `group ชื่อ is A, B, C;` | รายชื่อ instance | ไม่มี | จัด instance ไว้ด้วยกันในกรอบมีชื่อ (ดูหัวข้อ "Group") |
| group | `label`, `comment`, `color`, `column`, `row`, `region`, `size`, `position` | เหมือน instance | ชื่อ group | ตั้งค่าทั้งกลุ่ม: หัวกรอบ, หมายเหตุ, สีพื้นกรอบ, ตำแหน่ง, ขนาดขั้นต่ำ |


```vhdl
layout is
    style     : classic;           -- classic (ค่าเริ่มต้น) | simple | schematic | rtl
    mode      : hybrid;            -- auto | hybrid (ค่าเริ่มต้น) | manual
    direction : left-to-right;     -- left-to-right | right-to-left | top-to-bottom | bottom-to-top
    routing   : orthogonal;        -- orthogonal (ค่าเริ่มต้น) | straight | polyline

    U_ADC ( position => (100, 150), locked => true, label => "ADC 12-bit" );
end layout;
```

| Setting | ค่า | ความหมาย |
|---|---|---|
| `style` | `classic` (ค่าเริ่มต้น), `simple`, `schematic`, `rtl` | หน้าตาของไดอะแกรม (ดูหัวข้อ 9) |
| `mode` | `auto`, `hybrid`, `manual` | `auto` ไม่สนใจ `position` / `hybrid`, `manual` ใช้ `position` ที่กำหนด ส่วนที่เหลือจัดอัตโนมัติ |
| `direction` | 4 ทิศ | ทิศการไหลหลักของไดอะแกรม |
| `routing` | `orthogonal`, `straight`, `polyline` | วิธีเดินสาย |

หมายเหตุ:

- เมื่อมี instance ที่กำหนด `position` สายจะถูกเดินใหม่แบบ orthogonal อย่างง่าย อาจไม่สวยเท่าแบบอัตโนมัติ
- ขาเข้า/ขาออกของ diagram (กล่องชื่อสัญญาณที่ขอบ เช่น `mic_in`, `filtered`) กำหนดตำแหน่งได้ด้วยชื่อสัญญาณ: `filtered ( position => (500, 120) );` ใช้ได้เฉพาะ `position` ถ้าไม่กำหนด เมื่อย้าย block ที่ต่ออยู่ ขานั้นจะย้ายตามไปอยู่ข้าง port ของ block ถ้ากำหนด `position` ให้ขานั้น จุดต่อสายจะหันเข้าหา block ที่ต่ออยู่เสมอ (วางไว้ขวาของ block ก็ต่อสายจากด้านซ้ายของกล่อง และหัวกล่องชี้กลับเข้าหา block)
- icon ของ library แสดงได้ทุกทิศ และใน `style : simple` จะแสดง icon เหนือ label

### กำหนดตำแหน่งคร่าว ๆ และขนาด *(Proposed)*

ไม่ต้องใส่พิกัด บอกแค่ "ประมาณไหน" แล้วปลั๊กอินจัดสายและระยะห่างให้เอง

```vhdl
layout is
    PRESSURE ( row => 1 );                 -- บนสุดของคอลัมน์
    PSU      ( region => bottom-left );    -- คอลัมน์แรก ล่างสุด
    USB      ( column => 3 );              -- คอลัมน์ที่ 3
    MCU      ( size => (200, 260) );       -- กว้าง, สูง ขั้นต่ำ (pixel)
    LCD      ( size => large );            -- small | medium | large
end layout;
```

| Setting | ค่า | ความหมาย |
|---|---|---|
| `column =>` | 1, 2, 3, ... | คอลัมน์ตามทิศการไหล (1 = คอลัมน์แรก) นับจากการจัดอัตโนมัติ |
| `row =>` | 1, 2, 3, ... | ลำดับภายในคอลัมน์ (1 = บนสุด ในไดอะแกรม left-to-right) |
| `region =>` | `left`, `center`, `right`, `top`, `middle`, `bottom` หรือคู่ เช่น `top-left`, `bottom-right` | ตำแหน่งบนจอ: `left` = คอลัมน์แรก, `center` = คอลัมน์กลาง, `right` = คอลัมน์สุดท้าย, `top`/`bottom` = บน/ล่างสุดในคอลัมน์ |
| `size =>` | `(W, H)` หรือ `small` / `medium` / `large` | ขนาด **ขั้นต่ำ** ถ้ามี port เยอะ กล่องจะขยายเองได้ |
| `comment =>` | `"ข้อความ"` | หมายเหตุในกล่อง: classic, schematic, rtl แสดงตัวเอียงใต้หัว block, simple แสดงเป็น `Note: ข้อความ` ใต้ label ขึ้นบรรทัดใหม่ด้วย `\n` เช่น `U1 ( comment => "SPI master\n1 kHz" );` |
| `color =>` | `red`, `orange`, `yellow`, `green`, `cyan`, `blue`, `purple`, `pink`, `gray` | สีพื้นกล่องโทนอ่อน ใช้ได้ทุก style (`grey` ก็ได้) เช่น `U_MCU ( color => blue );` ไม่รองรับ RGB ใน editor คลิกขวา block หรือกรอบ group แล้วเลือกจากแถบสีได้ (ช่องขีดแดง = ลบสี) ใช้กับชื่อสัญญาณได้ด้วย: `pre ( color => red );` ทำให้เส้นสัญญาณเป็นสีนั้นโทนเข้ม (คลิกขวาที่เส้นใน editor ก็เลือกสีได้) |

กฎ:

- `column` และ `row` มีผลเหนือส่วนที่ตรงกันของ `region`
- ถ้ามี `position` (ในโหมด hybrid/manual) จะใช้ `position` แทน column/row/region
- `size` ใช้ได้กับทุก block รวมถึง block ที่มี icon
- `region` คิดตามจอ เช่น `left` จะเป็นด้านซ้ายเสมอ แม้ direction เป็น `right-to-left`
- instance เดียวเขียนได้หลายบรรทัด เช่น `U1 ( position => (0, 0) );` กับ `U1 ( label => "ชื่อ" );` ค่าจะรวมกัน ถ้าซ้ำ key ใช้บรรทัดหลังสุด


#### ตัวอย่าง `column` และ `row`

ปลั๊กอินจัด block เป็นคอลัมน์ตามทิศการไหล (left-to-right: ซ้ายไปขวา) โดยดูจากการต่อสาย:

- **`column`** = ย้าย block ไปอยู่คอลัมน์ที่กำหนด (ซ้าย ↔ ขวา) นับ 1 จากคอลัมน์แรกของการจัดอัตโนมัติ
- **`row`** = สลับลำดับ block ในคอลัมน์เดียวกัน (บน ↔ ล่าง) 1 = บนสุด

**ก่อน** (จัดอัตโนมัติ): `U_PSU` ไม่มีสายเข้า จึงไปอยู่คอลัมน์แรกเหนือ `U_SENSOR` และ `U_RADIO` อยู่เหนือ `U_LED`

```hdldiagram
diagram "Sensor node" is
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

**หลัง**: ย้าย `U_PSU` ไปคอลัมน์ 2 ใต้ `U_ADC` และให้ `U_LED` ขึ้นไปอยู่บนสุดของคอลัมน์

```hdldiagram
diagram "Sensor node" is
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
    U_PSU ( column => 2, row => 2 );   -- คอลัมน์ 2 ลำดับที่ 2 (ใต้ U_ADC)
    U_LED ( row => 1 );                -- บนสุดของคอลัมน์ (เหนือ U_RADIO)
end layout;
```

ข้อควรรู้:

- ใน direction `top-to-bottom` คอลัมน์จะเป็นแถวแนวนอนแทน (`column` = บน ↔ ล่าง, `row` = ซ้าย ↔ ขวา)
- เลขคอลัมน์นับจากการจัดอัตโนมัติ ถ้าใส่ block ไว้คอลัมน์เดียวกับ block ที่มันต่อสายด้วย (เช่น `U_PSU ( column => 3 )` ซึ่งเป็นคอลัมน์ของ `U_MCU`) block อื่นอาจถูกดันไปทางขวา 1 คอลัมน์
- ถ้าอยากวางแบบระบุพิกัดเป๊ะ ๆ ใช้ `position => (x, y)` แทน

ตัวอย่างทีละขั้น (row อย่างเดียว, column อย่างเดียว, ทั้งคู่, top-to-bottom) อยู่ในโน้ต **Layout Column Row**

ดูตัวอย่างเปรียบเทียบได้ที่โน้ต **Layout Placement**

### Group: จัด instance เป็นกลุ่ม

`group ชื่อ is A, B, C;` จัด instance ที่ระบุไว้ติดกันในกรอบเส้นประมีชื่อ ใช้ได้ทุก style แล้วตั้งค่าทั้งกลุ่มด้วยชื่อ group เหมือน instance

```vhdl
layout is
    group POWER   is U_BATT, U_LDO;
    group SENSING is U_TEMP, U_HUM, U_ADC;

    POWER   ( label => "Power supply", position => (40, 300) );   -- ย้ายทั้งกลุ่ม
    SENSING ( comment => "analog front end", row => 1 );

    U_LDO   ( position => (200, 40) );   -- นับจากมุมบนซ้ายของ POWER
end layout;
```

- **ค่าของ group**:
  - `label` = หัวกรอบ (ไม่ใส่ = ชื่อ group)
  - `comment` = หมายเหตุตัวเอียงใต้หัว
  - `color` = สีพื้นกรอบ (อ่อนกว่าสีของ block) ไม่ใส่ = กรอบเทา ไม่มีสีพื้น
  - `column` / `row` / `region` = ตำแหน่งทั้งกลุ่ม
  - `size` = ขนาดกรอบขั้นต่ำ
  - `position` = จุดเริ่มของกลุ่ม
- **`position` ของสมาชิก นับจากจุดเริ่มของกลุ่ม** (relative): แก้ `position` ของ group บรรทัดเดียว สมาชิกย้ายตามทั้งหมด
- **`row` / `column` ของสมาชิก** จัดลำดับภายในกลุ่ม
- **ผสมได้**: group อัตโนมัติ + สมาชิกมีพิกัด, group มีพิกัด + สมาชิกจัดอัตโนมัติ ฯลฯ กรอบจะขยายให้ครอบสมาชิกเอง
- **ใน editor**:
  - สร้าง group: `Ctrl`+คลิก (หรือ `Shift`+คลิก) เลือกหลาย block แล้วคลิกขวาที่ block ที่เลือก → *Group…* ใส่ชื่อและหัวกรอบ (ไม่ใส่ก็ได้)
  - คลิกขวา block ในกลุ่ม → *Remove from group*; คลิกขวากรอบ → *Rename group*, *Ungroup* (ลบ group แต่ block ยังอยู่)
  - block ที่มี `position` อยู่แล้ว จะอยู่ที่เดิมตอนเข้า/ออกกลุ่ม (editor คำนวณพิกัด relative ให้)
  - ลากกรอบ = ย้ายทั้งกลุ่ม (เขียน `position` ของ group), ลาก block ในกลุ่ม = เขียน `position` แบบ relative, ดับเบิลคลิกกรอบ = ลบ `position` ของ group
- **กฎ**: instance อยู่ได้ 1 group (ซ้ำจะได้ warning), ชื่อ group ห้ามซ้ำกับชื่อ instance หรือ signal (error), ยังไม่รองรับ group ซ้อน group

ดูตัวอย่างทีละขั้นได้ที่โน้ต **Layout Group**

### Note: ข้อความวางอิสระ

`note ชื่อ is "ข้อความ";` วาดข้อความอิสระ (ไม่มีกรอบ) ลงใน diagram ใช้เขียนคำอธิบาย หมายเหตุ หรือ TODO ได้ทุก style

```vhdl
layout is
    note N_CLK is "Clock domain: 50 MHz\nAll blocks share sys_clk";   -- \n = ขึ้นบรรทัดใหม่
    N_CLK  ( position => (0, -80) );      -- วางตามพิกัด
    note N_TODO is "TODO: add DMA";       -- ไม่ใส่ position: วางเรียงใต้ diagram
    N_TODO ( color => blue );
end layout;
```

- **ค่าของ note**: `position` (พิกัด ใช้ได้ทุก `mode`), `size` (ขนาดพื้นที่ขั้นต่ำ), `color` (สีตัวอักษร โทนเดียวกับสี signal)
- **ไม่มีผลกับ layout**: block ไม่ขยับหนี note และเส้นลากผ่านใต้ note ได้ จึงควรวางในที่ว่าง
- **ข้อความ**: ใส่ `"` ในข้อความไม่ได้ (ใช้ `'` แทน)
- **ใน editor**: ลาก note ไปวางได้เลย, ปุ่ม **+ Note** (วางไว้แถวล่างของรูป) หรือคลิกขวาที่ว่าง → *Add note here…* (วางตรงนั้น), คลิกขวา note → *Edit text…*, *Automatic position*, *Delete note* และเลือกสี, ดับเบิลคลิก = ลบ `position`
- **กฎ**: ชื่อ note ห้ามซ้ำกับชื่อ instance, signal หรือ group (error)

### วาง port ด้านบน / ล่าง / ซ้าย / ขวา

ปกติ port วางตามทิศ (`in` ฝั่งรับ, `out` ฝั่งส่ง) ถ้าต้องการย้าย port ใดไปขอบอื่น ให้เขียนใน layout:

```vhdl
layout is
    U_MCU.clk ( side => top );      -- clock ไว้ด้านบน
    U_MCU.rst ( side => top );
    U_MCU.irq ( side => bottom );   -- interrupt ไว้ด้านล่าง
end layout;
```

- ค่าได้แก่ `top`, `bottom`, `left`, `right` ตามที่เห็นบนจอ (ไม่ขึ้นกับ `direction`)
- กำหนดราย instance: instance อื่นของ component เดียวกันวางต่างกันได้ ใช้ได้กับ component จาก library และทุก style
- ถ้าชื่อ instance หรือ port ไม่มีอยู่ หรือกำหนด port เดิมซ้ำ (ใช้ค่าสุดท้าย) จะได้ warning
- ใน editor คลิกขวาที่ port แล้วเลือก *Move to top / bottom / left / right* หรือ *Automatic side* เพื่อลบบรรทัดออก

### เรียง port ตามลำดับที่ประกาศ (`ports => declared`)

ปกติ port ในแต่ละด้านของ block จะเรียงตามตำแหน่งของ block ที่สายต่อไป เพื่อให้สายไขว้กันน้อยที่สุด จึงอาจไม่ตรงกับลำดับใน component เช่น clock ของ PLL ถ้าต้องการให้เรียงตามที่ประกาศ (เหมือนใน datasheet ของ IP) ให้ใส่ `ports => declared` ที่ instance นั้น:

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
    pll_0 ( ports => declared );   -- c0 .. c3 แล้ว locked เรียงจากบนลงล่างตามที่ประกาศ
end layout;
```

- ถ้าลบบรรทัด `ports => declared` ออก `pll_0` จะเรียงเป็น `c0_25M, c2_40M, c1_50M, locked, c3_100M` ตามสายที่ต่อ
- ค่าได้แก่ `declared` (ตามลำดับใน component) และ `auto` (ค่าเริ่มต้น เรียงตามสาย)
- กำหนดราย instance และใช้ร่วมกับ `side =>` ได้: port ที่ย้ายไปขอบอื่นก็เรียงตามลำดับที่ประกาศในขอบนั้น
- แลกกับสายที่อาจไขว้กันมากขึ้น

### Style `simple` *(Proposed)*

- กล่องแสดงเพียง label กลางกล่อง: ใช้ `label` ถ้ากำหนด ไม่งั้นใช้ชื่อ instance โดยแปลง `_` เป็นช่องว่าง (`MOTOR_DRIVE` → "MOTOR DRIVE") ขึ้นบรรทัดใหม่ใน label ด้วย `\n` เช่น `U1 ( label => "N-EMB-120\nロードセル" );` (`label` ใช้กับ style อื่นด้วย: classic, schematic, rtl จะแสดงแทนชื่อ instance ที่หัว block โดยชื่อ component ยังอยู่ด้านล่าง)
- แสดงชื่อ port ตัวเล็กด้านในขอบกล่อง ไม่แสดงชื่อสาย แต่สายหลายบิต (`std_logic_vector`) แสดงขนาด เช่น `[7:0]`, port ที่ยังไม่ได้ต่อแสดงเป็นสีจาง
- `comment` แสดงเป็น `Note: ...` ใต้ label
- ปลั๊กอินพยายามจัดให้ลูกศรระหว่างกล่องเป็นเส้นตรง

ดูตัวอย่างเต็มได้ที่โน้ต **Simple System Block Diagram**

---

## 9. Style

| Style | ใช้กับ | หน้าตา |
|---|---|---|
| `classic` (ค่าเริ่มต้น) | System Block Diagram | block พื้นเทาอ่อน มีชื่อ instance ชนิด ชื่อ port, pin สี่เหลี่ยม, ชื่อสัญญาณ 1 จุดกลางสาย |
| `simple` | ภาพรวม / แบบ textbook | กล่องมีข้อความกลางกล่อง และชื่อ port ตัวเล็กด้านในขอบกล่อง ไม่มีชื่อสาย (สายหลายบิตแสดงขนาด `[a:b]`) |
| `schematic` | Circuit / Analog Block Diagram | แบบ schematic: block ไม่มีพื้น เส้นบาง, pin เป็นจุดกลม, ชื่อ net ที่ปลายสายทุกจุดที่ต่อ block (ฝั่งต้นทางมีขนาด เช่น `[11:0]`, ฝั่งปลายทางมีแค่ชื่อ) |
| `rtl` | FPGA / RTL Block Diagram | กรอบเส้นประรอบทั้ง diagram (top-level module) พร้อมชื่อ, port clock (`clk`, `clock`, `*_clk`, `clk_*` ที่เป็น `in`) มีเครื่องหมาย `>`, สาย vector มีขีดเฉียงบอกจำนวนบิต, block พื้นฟ้าอ่อน |

Style เปลี่ยนเฉพาะการแสดงผล ไม่เปลี่ยนกฎของภาษา เขียนไว้ใน layout:

```vhdl
layout is
    style : rtl;
end layout;
```

ถ้าไม่มี layout block หรือไม่ใส่ `style` จะได้ `classic`

> `profile` ถูกเอาออกแล้ว: `profile : circuit` → `style : schematic`, `profile : fpga` → `style : rtl`, `profile : system` → ลบทิ้ง (เป็นค่าเริ่มต้น)

---

## 10. ข้อความ Error / Warning ที่พบบ่อย

ปลั๊กอินแสดงผลตรวจสอบใต้ไดอะแกรม พร้อมบรรทัด/คอลัมน์

| ข้อความ | สาเหตุ | วิธีแก้ |
|---|---|---|
| `Expected 'is' after the diagram name` | เขียน `diagram "T" {` แบบเก่า | ใช้ `diagram "T" is ... begin ... end diagram;` |
| `Remove the ';' after the last port declaration.` | มี `;` หลัง port ตัวสุดท้าย | ลบ `;` ก่อน `)` |
| `Signal 'x' is not declared.` | ใช้ signal ที่ไม่ได้ประกาศ | เพิ่ม `signal x;` |
| `Unknown component 'X'.` | ไม่มี component นี้ทั้งที่ประกาศเองและใน library | ประกาศ component หรือตรวจชื่อ |
| `Component 'X' has no port 'p'.` | ชื่อ port ผิด | ข้อความจะบอกรายชื่อ port ที่มี |
| `Type mismatch on U1.p ...` | ชนิด/ความกว้างไม่ตรงกัน | แก้ชนิดของ signal หรือ port |
| `Port 'p' is mapped more than once` | ต่อ port เดียวกันซ้ำ | ลบคู่ที่ซ้ำ |
| `Signal 'x' has multiple drivers` *(warning)* | มีหลาย `out` ขับ signal เดียว (ยกเว้น `bus`) | ตรวจการต่อสาย |
| `Input port U1.p is not connected.` *(warning)* | port `in` ไม่ได้ต่อ | ต่อสาย หรือปล่อยไว้ถ้าตั้งใจ |
| `Signal 'x' is declared but not connected.` *(warning)* | ประกาศแต่ไม่ได้ใช้ | ลบหรือนำไปต่อ |
| `'generic map' is not supported yet` | ใช้ generic | ยังไม่รองรับ (Phase 2) |
| `'profile' was removed` | ใช้ `profile` แบบเก่า | เปลี่ยนเป็น `style : schematic` (เดิม circuit) หรือ `style : rtl` (เดิม fpga) / `profile : system` ลบทิ้ง |
| `Expected ':' or '(' after 'X'` | layout เขียนผิดรูปแบบ | `style : simple;` หรือ `X ( row => 1 );` |
| `Unknown region '...'` | region สะกดผิดหรือซ้ำแกน (เช่น `top-bottom`) | ใช้ `left/center/right` คู่กับ `top/middle/bottom` |
| `Unknown symbol 'x'` | ชื่อใน `symbol` ไม่มีใน library | ข้อความจะบอกรายชื่อ symbol ที่ใช้ได้ |
| `... has a position; column, row and region are ignored` *(warning)* | ใส่ทั้ง position และ column/row/region | เลือกใช้อย่างใดอย่างหนึ่ง |

---

## 11. ตัวอย่างรวม (System Block Diagram แบบ simple)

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

---

## 12. Cheat sheet

```vhdl
diagram "T" is
    component C is port ( a : in T; b : out T ); end component;
    component D is
        symbol : amplifier;                  -- icon จาก library
        port ( x : in T; y : out T );
    end component;
    signal s : std_logic;                    -- std_logic | std_logic_vector(7 downto 0) | bus
    signal f;                                -- ไม่ใส่ชนิด: ใช้ชนิดจาก port
begin
    U1 : C port map ( a => s1, b => s2 );    -- คั่นด้วย ,
end diagram;

layout is
    style     : simple;                      -- classic | simple | schematic | rtl
    mode      : hybrid;                      -- auto | hybrid | manual
    direction : left-to-right;               -- left-to-right | right-to-left | top-to-bottom | bottom-to-top
    routing   : orthogonal;                  -- orthogonal | straight | polyline
    U1 ( position => (100, 50), locked => true, label => "Text" );
    U2 ( column => 2, row => 1, region => top-left, size => (160, 120) );   -- size => small | medium | large
    group G is U1, U2;                       -- กรอบรอบ U1, U2
    G ( label => "Group", position => (40, 40) );   -- position ของสมาชิกนับจาก G
    note N is "ข้อความ\nบรรทัดสอง";            -- กล่องข้อความอิสระ
    N ( position => (0, -80), color => yellow );
end layout;
```
