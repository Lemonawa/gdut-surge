# gdut-surge

大学城校区 iPhone 的 Surge 本地模块。只在 `gdut` Wi-Fi 且 IPv4 实际走 Wi‑Fi 时检查。加入网络时检查一次，连着 Wi‑Fi 但认证过期则靠每 10 分钟的巡检兜底。默认**只检测和通知**，不发送账号密码。

## 安装与验证

1. 建议 Surge iOS 5.10.0 或更新版本。在「文件」里把 `GDUT.sgmodule` 和 `gdut.js` 一起放在 Surge 当前配置所在目录（选本机、非同步目录），然后在 Surge 的模块列表启用。私有仓库请下载文件后本地安装，不要把 GitHub token 放在 URL 里。
2. 连大学城 `gdut`，开启 Surge。手动运行 `GDUT-Check`；也可以等网络切换或定时脚本。先用只检测模式试一次。若学校登录页要求认证，模块应提示「校园网需要认证」。运行时可对照 Surge 的 Wi-Fi 接口（默认 `en0`）和请求记录，确认规则走 Wi‑Fi，不用蜂窝结果判断校园网是否在线。
3. **自动补登是可选实验功能**。只在确认接受下面的风险后，才在本机副本开头的 `LOCAL` 设置 `autoLogin: true`，在本地填自己的学号和密码。不要同步、上传或分享编辑过的文件。补登前只查询计费状态，不自动确认计费。计费待确认、密码错误会停，人工处理后再运行 `GDUT-Reset`。
4. 补登后再用同一条 Wi‑Fi 测出口；仅在出口验证通过时通知「已恢复」。正常在线不会反复发登录请求，不发送保活包来阻止服务端到期。

## 限制

- **学校 ePortal 仍以 HTTP GET 提交校园账号密码**。未经加密的 Wi-Fi 上，凭据可能被监听，也可能出现在 Surge 的请求记录里；SSID 不是可信的网络身份。模块不打印账号、密码或带参数的网址，但无法阻止 Surge 本身记录。建议保留默认只检测模式；如果不能接受这些风险，不要启用自动补登。
- 只接受跳往学校已知入口的 HTTP 重定向；超时、陌生重定向、其它回包不算退登，不提交密码。如果学校的探测行为与模拟不一致，先用学校官方页面手动认证。
- iOS 的 `wake-system` 用于尝试唤醒定时任务，但锁屏、低电量或 VPN 未运行时不保证准点。还没用真实广工 Wi-Fi 测过，尤其是探测返回、接口绑定、无 MAC 字段提交和锁屏定时。提供的是可试装版本，不保证每次都能恢复。
- 仅针对大学城，不做身份伪装、设备位规避或跨校区自动猜测。模块不修改 MITM、DNS、全局代理、APNs 或校园账号设置。

## 测试

`node --test`，模拟 Surge 的网络、存储和通知接口，不访问真实网络。

参考：[gdut-net](https://github.com/Lemonawa/gdut-net) · [广工 iPhone 登录指引](https://nic.gdut.edu.cn/info/1029/2401.htm) · [Surge 模块](https://manual.nssurge.com/profile/module.html) · [Surge 脚本](https://manual.nssurge.com/scripting/overview.html)。
