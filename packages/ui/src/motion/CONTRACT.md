# motion-ui

为 `@zcode/ui` 提供统一的微动效时长、贝塞尔曲线常量及轻量纯展示动效原语（如 `CopyStateIcon`），与 `packages/ui/src/styles.css` 中的 `--zcode-duration-*`、`--zcode-ease-*` 保持一致。

不变量：

- 仅使用 GPU 合成属性（`transform`、`opacity`、SVG `stroke-dasharray`），不引入 `transition-all`。
- 严格遵循 `prefers-reduced-motion: reduce`：CSS 与 `motion/react` / WAAPI 均须在减动效模式下归零。
- 不持有业务或会话状态，不依赖服务层或运行时。
