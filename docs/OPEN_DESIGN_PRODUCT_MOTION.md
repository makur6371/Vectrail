# OpenDesign product motion references (independent implementation)

The Vectrail product presets were independently implemented with the existing absolute-time seek contract, inspired by the product/motion categories documented in [OpenDesign official video templates](https://github.com/nexu-io/open-design/tree/7f5c0c0d96313388847a0a3aa66a87b7fb6b020d/plugins/_official/video-templates). Upstream licensing/provenance is documented in [HYPERFRAMES-ATTRIBUTIONS.md](https://github.com/nexu-io/open-design/blob/7f5c0c0d96313388847a0a3aa66a87b7fb6b020d/plugins/_official/video-templates/HYPERFRAMES-ATTRIBUTIONS.md). No upstream code, footage, branding assets, logo, font, image or audio was embedded or copied. This is a Vectrail-native implementation, not a pixel-identical port, and it is not affiliated with any upstream artists.

| Vectrail preset | Reference concept | Upstream license / provenance |
| --- | --- | --- |
| od_product_promo | frame-product-promo | Apache-2.0, heygen-com/hyperframes registry/examples/product-promo |
| od_product_journey | frame-product-promo-30s | MIT, Nate Herk hyperframes-student-kit; original structure redesigned here |
| od_product_logo_outro | frame-logo-outro | Apache-2.0, nexu-io/html-video original; our generic geometric mark |
| od_product_liquid | frame-liquid-bg-hero | Apache-2.0, nexu-io/html-video original |
| od_product_build_minimal | frame-build-minimal | Apache-2.0 OD implementation inspired by MIT huashu-design |
| od_product_swiss | frame-swiss-grid | Apache-2.0, heygen-com/hyperframes |
| od_product_signal | frame-bold-signal | Apache-2.0 OD implementation inspired by MIT frontend-slides |
| od_product_voltage | frame-creative-voltage | Apache-2.0 OD implementation inspired by MIT frontend-slides |

Input fields: width, height, duration, title, subtitle, six-digit hex accent, light/dark and transparent background. Full self-contained HTML Canvas, no dependencies or external requests. Responsive landscape and portrait composition. `window.__vectrailSeek(seconds)` redraws the absolute-time state without timer, browser refresh or mutating previous frames. The product UI is an illustrative, generic dashboard rather than footage of a real product. Text is escaped and length-limited; long copy wraps and truncates at a bounded line count. No rendered-video licensing assumption.

## Round two

| Preset | OpenDesign registry concept | Upstream provenance / license |
| --- | --- | --- |
| od_product_glitch_title | frame-glitch-title | nexu-io/html-video, Apache-2.0 original |
| od_product_light_leak | frame-light-leak-cinema | nexu-io/html-video, Apache-2.0 original |
| od_product_warm_grain | frame-warm-grain | heygen-com/hyperframes, Apache-2.0 |
| od_product_play_mode | frame-play-mode | heygen-com/hyperframes, Apache-2.0 |
| od_product_organic | frame-takram-organic | Apache-2.0 OD original inspired by MIT huashu-design |
| od_product_vignelli | frame-vignelli | heygen-com/hyperframes, Apache-2.0 |

All round-two compositions are original Canvas drawing implementations, not copies. Optional themeTokens overrides background, surface, text, muted, accentSecondary and border with validated six-digit hex colors; accentColor remains primary. The individual palettes have dark/light variants and distinct default color identities. The product promo, cinematic light leak, and warm grain templates support an optional imageDataUrl (trusted local material after host checks; PNG/JPEG/WebP base64 only, max 8 MiB encoded string). Image aspect ratio is preserved using center-cover cropping. The HTML embeds a validated img element rather than issuing any external network request. Image decode triggers redraw at the current absolute frame; preview waits for the image to finish loading. Image source selection itself is managed by the host.
