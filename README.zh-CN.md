<!-- Copyright (c) 2026 OpenAgenet contributors -->
<!--
Initial author: JINLIANG XU
Email: jlxufly@gmail.com
-->

# OAN身份栈测试床

[English](README.md) | [简体中文](README.zh-CN.md)

`oan-identity-stack-testbed`是OpenAgenet（OAN）身份集成组件的独立测试与互操作环境，用于组合SDK、社区Skill、身份运行时、身份边车、身份网关、A2A、MCP和Hermes，并验证从注册发现到双向身份核验和受保护业务调用的完整边界。

测试床不替代组件仓自身的单元测试，也不作为生产OAN服务。它为跨组件、跨进程、跨协议和跨主机场景提供统一的可执行验收环境。

测试床把组件级能力声明转换为可执行组合：启动确定性的A2A、MCP、HTTP、Hermes、Runtime、Sidecar和Gateway进程，分配真实或隔离OAN身份，让原生协议对象经过受保护边界，并同时观察核验结论和独立记录的业务副作用。

该环境面向跨仓开发人员和安全审查人员。用例失败时应能够判断问题属于SDK、身份运行时、网关、边车、原生适配器、身份材料、服务契约还是测试工具，而不是只报告一个大型演示失败。

默认流程不依赖大模型，使密码学、协议和状态机错误具有确定性。Hermes模型模式可以另行启用，但不会改变原生身份和传输门禁的验收含义。

## 当前能力

- 固定A2A、MCP、HTTP和Hermes实例，明确端口、资源预算、状态目录、上游版本以及本地/Ubuntu启动方式；
- 可复用的已注册控制方和资源身份，以及用于当前VC/VP测试的隔离夹具，避免把历史凭证误作当前正向材料；
- SDK和社区Skill注册、发现、控制方、发布恢复、身份交接和生命周期集成用例；
- 身份运行时存储、密钥提供者、策略、双向核验、VP、防重放、回执、发布恢复和原生证明用例；
- 通过真实认证IPC验证身份边车与网关的保护入口、出站VP、响应证明、后端绕过拒绝和清理；
- 原生MCP stdio/Streamable HTTP、A2A任务消息、普通HTTP、SSE、取消、重试、篡改、错误受众、过期和重放用例；
- 官方网络只读检查及显式保护的写入注册，并生成每次Run独立的脱敏证据；
- 有范围用户下运行的Windows本地和Ubuntu重复流程，不重启或修改生产OAN服务；
- 机器可读拓扑要求、能力探测、通过/失败/阻塞结果、报告脱敏和覆盖率检查。

验收模型同时观察两个独立事实：OAN组件报告了什么，以及受保护业务操作是否实际执行。拒绝用例必须给出预期的有界原因且没有未授权副作用；响应篡改用例可以观察到一次后端执行，但必须证明调用方拒绝了不可信结果。

当前已实现用例覆盖L0注册发现、L1证据和双向核验，以及选定Runtime、Sidecar、Gateway、Skill、MCP、A2A、HTTP和Hermes路径的L2身份绑定业务调用。真实适配器或环境尚不可用的清单项明确标为阻塞，不计为通过。

## 测试范围

- SDK及社区Skill的注册、发现和身份材料交接；
- 身份运行时的加密存储、受控签名、发布恢复和互相核验；
- MCP stdio、MCP Streamable HTTP、A2A和普通HTTP绑定；
- 身份边车与身份网关的真实IPC和流量边界；
- VP请求、出示、验证和回执；
- 受保护调用、响应证明、流式响应、取消和重放防护；
- 官方OAN网络只读检查及显式启用的注册测试；
- Windows和Ubuntu环境中的可重复集成验证。

## 仓库结构

- `adapters/`：真实组件适配器；
- `config/`：拓扑、实例和公开测试身份配置；
- `fixtures/`：原生协议及身份夹具；
- `scenarios/`：组合场景；
- `scripts/`：本地、服务器和集成执行脚本；
- `test-cases/`：按能力层划分的验收用例；
- `tests/`：测试床自身的单元和集成测试；
- `.state/identities/`：仅用于私有测试床的固定测试身份；
- 其他`.state/`、`vendor/`、`dist/`和`node_modules/`：运行时或生成内容。

## 快速开始

```powershell
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
npm run lab -- start
```

另一个终端中执行：

```powershell
npm run lab -- check
npm run smoke:native
```

## 集成测试

```powershell
npm run integration:validate
npm run integration:native
npm run integration
```

要求所有选定场景均可执行时：

```powershell
npm run integration:require-ready
```

各适配器通过实际公开接口调用真实组件。测试报告位于`.state/integration-reports/`，不会记录私钥、完整凭证或证明值。

## 官方网络端到端检查

默认模式只读检查官方注册、发现和根节点状态，并核对预置测试资源的DID文档、资源包、控制关系和协议绑定：

```powershell
npm run official:e2e
```

生产注册写入需要命令参数和环境变量双重启用：

```powershell
$env:OAN_OFFICIAL_E2E_ALLOW_WRITES = '1'
npm run official:e2e:write
Remove-Item Env:OAN_OFFICIAL_E2E_ALLOW_WRITES
```

每次写入测试生成新的资源身份，固定控制方只用于授权，不修改既有固定资源。

## Ubuntu服务器流程

在`/data/oan`下使用独立检出目录，以非特权测试用户运行。准备和服务脚本只管理测试床自己的systemd临时单元、端口和状态，不重启生产OAN服务。

```bash
sudo bash scripts/prepare-server.sh
sudo node scripts/server.mjs preflight
sudo node scripts/server.mjs start
sudo node scripts/server.mjs test
sudo node scripts/server.mjs stop
```

所有监听默认绑定`127.0.0.1`，远程开发通过SSH转发访问。

## 能力层级

- G0–G2：身份导入、注册发现、公共证据、发布恢复和基础互操作；
- G3/G4：持久化双向身份核验及同步原生协议调用；
- G5：身份边车、身份网关和完整受保护拓扑。

详细场景、条件和断言见[`test-cases/README.md`](test-cases/README.md)及`test-cases/requirements.json`。

## 许可证

本测试床采用`AGPL-3.0`许可证。
