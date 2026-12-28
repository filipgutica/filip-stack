import "react";

// The figures pass each item's place to the stylesheet as a custom property, such as `--i`.
declare module "react" {
  interface CSSProperties {
    [name: `--${string}`]: string | number | undefined;
  }
}
