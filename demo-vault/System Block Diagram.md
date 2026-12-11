# System Block Diagram — Smart Factory Edge Gateway

An example **System Block Diagram** (`profile: system`) written in HDLDiagram.

The gateway collects data from sensors and a motor drive, processes it on an application SoC, and sends it to the plant network over Ethernet and Wi-Fi.

## Conventions used

| Connection | Type | Examples |
|---|---|---|
| Interface or bus (protocol not modeled) | `bus` | I2C, SPI, RGMII, DDR4, eMMC, USB |
| Single control or status line | `std_logic` | Interrupts, resets, enables, PWM, clocks |
| Multi-bit data with a known width | `std_logic_vector` | Parallel ADC data |

## Overall architecture

```hdldiagram
diagram "Smart Factory Edge Gateway" {
    profile: system

    // ---------------- Power and clocking ----------------
    component Power_Mgmt is
        port (
            pwr_en  : in  std_logic;
            pgood   : out std_logic;
            reset_n : out std_logic
        );
    end;

    component Oscillator_25MHz is
        port (
            clk : out std_logic
        );
    end;

    // ---------------- Field side ----------------
    component Sensor_Array is
        port (
            i2c : inout bus;
            irq : out   std_logic
        );
    end;

    component Analog_Frontend is
        port (
            sample_clk : in  std_logic;
            samples    : out std_logic_vector(15 downto 0)
        );
    end;

    component Motor_Driver is
        port (
            pwm   : in  std_logic;
            fault : out std_logic
        );
    end;

    // ---------------- Processing ----------------
    component Application_SoC is
        port (
            clk        : in    std_logic;
            reset_n    : in    std_logic;
            sensor_irq : in    std_logic;
            motor_flt  : in    std_logic;
            adc_data   : in    std_logic_vector(15 downto 0);
            i2c        : inout bus;
            pwm        : out   std_logic;
            adc_clk    : out   std_logic;
            ddr        : inout bus;
            emmc       : inout bus;
            rgmii      : inout bus;
            sdio       : inout bus;
            spi        : inout bus;
            usb        : inout bus
        );
    end;

    component DDR4_Memory is
        port ( ddr : inout bus );
    end;

    component eMMC_Storage is
        port ( emmc : inout bus );
    end;

    // ---------------- Connectivity and HMI ----------------
    component Ethernet_PHY is
        port (
            clk   : in    std_logic;
            rgmii : inout bus;
            mdi   : inout bus
        );
    end;

    component RJ45_Connector is
        port ( mdi : inout bus );
    end;

    component WiFi_Module is
        port ( sdio : inout bus );
    end;

    component HMI_Display is
        port ( spi : inout bus );
    end;

    component USB_Service_Port is
        port ( usb : inout bus );
    end;

    // ---------------- Signals ----------------
    signal sys_pwr_en   : std_logic;
    signal pgood        : std_logic;
    signal sys_reset_n  : std_logic;
    signal clk_25m      : std_logic;
    signal sensor_irq   : std_logic;
    signal motor_fault  : std_logic;
    signal motor_pwm    : std_logic;
    signal adc_clk      : std_logic;
    signal adc_samples  : std_logic_vector(15 downto 0);

    signal i2c_bus      : bus;
    signal ddr_bus      : bus;
    signal emmc_bus     : bus;
    signal rgmii_bus    : bus;
    signal mdi_bus      : bus;
    signal sdio_bus     : bus;
    signal spi_bus      : bus;
    signal usb_bus      : bus;

    begin
        U_PWR : Power_Mgmt
            port map (
                pwr_en  => sys_pwr_en,
                pgood   => pgood,
                reset_n => sys_reset_n
            );

        U_OSC : Oscillator_25MHz
            port map ( clk => clk_25m );

        U_SENS : Sensor_Array
            port map ( i2c => i2c_bus, irq => sensor_irq );

        U_AFE : Analog_Frontend
            port map ( sample_clk => adc_clk, samples => adc_samples );

        U_MOTOR : Motor_Driver
            port map ( pwm => motor_pwm, fault => motor_fault );

        U_SOC : Application_SoC
            port map (
                clk        => clk_25m,
                reset_n    => sys_reset_n,
                sensor_irq => sensor_irq,
                motor_flt  => motor_fault,
                adc_data   => adc_samples,
                i2c        => i2c_bus,
                pwm        => motor_pwm,
                adc_clk    => adc_clk,
                ddr        => ddr_bus,
                emmc       => emmc_bus,
                rgmii      => rgmii_bus,
                sdio       => sdio_bus,
                spi        => spi_bus,
                usb        => usb_bus
            );

        U_DDR : DDR4_Memory
            port map ( ddr => ddr_bus );

        U_EMMC : eMMC_Storage
            port map ( emmc => emmc_bus );

        U_PHY : Ethernet_PHY
            port map ( clk => clk_25m, rgmii => rgmii_bus, mdi => mdi_bus );

        U_RJ45 : RJ45_Connector
            port map ( mdi => mdi_bus );

        U_WIFI : WiFi_Module
            port map ( sdio => sdio_bus );

        U_LCD : HMI_Display
            port map ( spi => spi_bus );

        U_USB : USB_Service_Port
            port map ( usb => usb_bus );
    end;
}
```

## Notes

- `pgood` is an output of the power stage that nothing inside the diagram consumes, so it is drawn as an off-diagram connector. The same applies to `sys_pwr_en`, which comes from outside the board.
- All interfaces use `bus`, so each one is drawn as a double line with arrowheads at both ends. The protocol name lives in the signal name (e.g. `rgmii_bus`), not in the type.
- Move the blocks with a `layout { ... }` block if a different arrangement is preferred. This changes only the presentation, not the structure.
