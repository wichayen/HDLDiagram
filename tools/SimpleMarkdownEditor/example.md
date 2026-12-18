---
title: Simple Markdown Editor example
tags: demo
---

# Simple Markdown Editor

One file, Obsidian-style preview. Text can be **bold**, *italic*, ~~struck~~, ==highlighted== or `code`, with #tags, [links](https://obsidian.md) and [[wiki links|wiki links]] (shown, not followed). %%This comment is hidden in the preview.%%

> [!tip] Callouts
> Write `> [!type] Title`. Types: note, info, tip, success, question, warning, failure, danger, bug, example, quote.

> [!warning]- Folded callout
> Click the title to open it.

## Tasks

- [x] Open a file
- [ ] Tick this box in the preview: the source changes too
- [ ] Press Ctrl+E for the reading view

## Table

| Block | Clock | Width |
|---|---|---|
| ADC | 50 MHz | 12 bit |
| FIR | 100 MHz | 16 bit |

## Mermaid

```mermaid
flowchart LR
    ADC[ADC] --> FIR[FIR filter] --> DEMOD[FM demod] --> DAC[Audio DAC]
```

## WaveDrom

```wavedrom
{ signal: [
  { name: "clk",  wave: "p......." },
  { name: "valid", wave: "0.1..0.." },
  { name: "data", wave: "x.345x..", data: ["a", "b", "c"] }
]}
```

## HDLDiagram

```hdldiagram
diagram "FPGA FM Receiver" is
    component FIR_Filter is
        port (
            clk      : in  std_logic;
            data_in  : in  std_logic_vector(11 downto 0);
            data_out : out std_logic_vector(15 downto 0)
        );
    end component;

    signal sys_clk  : std_logic;
    signal adc_data : std_logic_vector(11 downto 0);
    signal fir_data : std_logic_vector(15 downto 0);
begin
    U_FIR : FIR_Filter
        port map ( clk => sys_clk, data_in => adc_data, data_out => fir_data );
end diagram;

layout is
    style : rtl;
    U_FIR ( color => blue );
end layout;
```
