# FPGA Block Diagram — SDR Receiver on a Zynq-class SoC FPGA

An example **FPGA Block Diagram** (`profile: fpga`) written in HDLDiagram.

It shows the IP blocks inside the FPGA, the sample-data path with its bit widths, and the AXI interconnect to the processor system and DDR memory.

## Conventions used

| Connection | Type | Why |
|---|---|---|
| Sample data inside the DSP chain | `std_logic_vector(n downto 0)` | The bit width matters to the reader |
| AXI / AXI-Stream / AXI-Lite, DDR, LVDS, Ethernet | `bus` | Interface-level connection; protocol shown by name only |
| Clocks, resets, interrupts, PLL lock | `std_logic` | Single control lines |

`pll`, `axi-dma` and `memory` are Standard Component Library blocks and need no `component` declaration.

## Receiver data path

```hdldiagram
diagram "SDR Receiver - FPGA Architecture" {
    profile: fpga

    // ---------- Programmable logic (PL) ----------
    component LVDS_ADC_Rx is
        port (
            clk     : in  std_logic;
            lvds    : in  bus;
            samples : out std_logic_vector(13 downto 0)
        );
    end;

    component DDC_NCO_Mixer is
        port (
            clk     : in  std_logic;
            din     : in  std_logic_vector(13 downto 0);
            cfg     : in  bus;
            iq_out  : out std_logic_vector(31 downto 0)
        );
    end;

    component CIC_Decimator is
        port (
            clk  : in  std_logic;
            din  : in  std_logic_vector(31 downto 0);
            dout : out std_logic_vector(31 downto 0)
        );
    end;

    component FIR_Compensator is
        port (
            clk    : in  std_logic;
            din    : in  std_logic_vector(31 downto 0);
            m_axis : out bus
        );
    end;

    component AXI_Interconnect is
        port (
            s_axi     : inout bus;
            m_axi_ddc : out   bus;
            m_axi_dma : inout bus
        );
    end;

    // ---------- Processing system (PS) ----------
    component Zynq_PS is
        port (
            dma_irq  : in    std_logic;
            m_axi_gp : inout bus;
            s_axi_hp : inout bus;
            ddr      : inout bus;
            eth      : inout bus
        );
    end;

    // ---------- Signals ----------
    signal ref_clk    : std_logic;
    signal ext_rst    : std_logic;
    signal dsp_clk    : std_logic;
    signal axi_clk    : std_logic;
    signal pll_locked : std_logic;
    signal dma_irq    : std_logic;

    signal adc_lvds   : bus;
    signal adc_iq_raw : std_logic_vector(13 downto 0);
    signal ddc_iq     : std_logic_vector(31 downto 0);
    signal cic_iq     : std_logic_vector(31 downto 0);

    signal iq_stream  : bus;   // AXI-Stream
    signal gp_axi     : bus;   // PS master AXI
    signal ddc_cfg    : bus;   // AXI-Lite to DDC
    signal dma_ctrl   : bus;   // AXI-Lite to DMA
    signal hp_axi     : bus;   // DMA to PS high-performance port
    signal ddr_if     : bus;
    signal eth_if     : bus;

    begin
        U_PLL : pll
            port map (
                clk_in   => ref_clk,
                reset    => ext_rst,
                clk_out0 => dsp_clk,
                clk_out1 => axi_clk,
                locked   => pll_locked
            );

        U_LVDS : LVDS_ADC_Rx
            port map ( clk => dsp_clk, lvds => adc_lvds, samples => adc_iq_raw );

        U_DDC : DDC_NCO_Mixer
            port map ( clk => dsp_clk, din => adc_iq_raw, cfg => ddc_cfg, iq_out => ddc_iq );

        U_CIC : CIC_Decimator
            port map ( clk => dsp_clk, din => ddc_iq, dout => cic_iq );

        U_FIR : FIR_Compensator
            port map ( clk => dsp_clk, din => cic_iq, m_axis => iq_stream );

        U_DMA : axi-dma
            port map (
                clk        => axi_clk,
                reset_n    => pll_locked,
                s_axis     => iq_stream,
                s_axi_lite => dma_ctrl,
                m_axi      => hp_axi,
                irq        => dma_irq
            );

        U_IC : AXI_Interconnect
            port map ( s_axi => gp_axi, m_axi_ddc => ddc_cfg, m_axi_dma => dma_ctrl );

        U_PS : Zynq_PS
            port map (
                dma_irq  => dma_irq,
                m_axi_gp => gp_axi,
                s_axi_hp => hp_axi,
                ddr      => ddr_if,
                eth      => eth_if
            );

        U_DDR : memory
            port map ( data => ddr_if );
    end;
}
```

## Reading the diagram

- **Clocking:** `U_PLL` turns `ref_clk` into `dsp_clk` for the DSP chain and `axi_clk` for the AXI side. `pll_locked` releases the DMA from reset.
- **Sample path (thick lines with widths):** LVDS receiver (14-bit) → DDC (32-bit I/Q) → CIC decimator → FIR compensator. The FIR output becomes an AXI-Stream (`iq_stream`).
- **Data movement:** `U_DMA` writes the stream through the PS high-performance port (`hp_axi`) into DDR.
- **Control path:** the PS configures the DDC and the DMA through `U_IC` (AXI-Lite).
- `adc_lvds`, `ref_clk`, `ext_rst` and `eth_if` leave the diagram, so they are drawn as off-diagram connectors.
