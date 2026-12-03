# 本地厚涂与云端自动路由

本轮接入面部五官（`face`）与整个人物（`full-body`）出图的质感厚涂（`cos`）与二次元厚涂（`anime`），包括通过同一接口创建的脸部厚涂任务。非厚涂、调色与其他工具保持已有路径。

## 使用

脸部厚涂面板新增“检测本地厚涂硬件”，只读取硬件、服务与模型就绪信息，不提交出图。生成前会再核对实际裁片尺寸和全部参考输入。

- 没有本地配置、模型文件缺失、ComfyUI未运行、节点不全、可用独立显存/内存不足，或工作流不支持全部输入：使用当前已选云端连接。
- 显存门槛来自所配置模型工作流的实测配置，不按显卡名称猜测，也不把共享内存当独立显存。目前本地适配支持可确认可用显存的NVIDIA CUDA设备；无法绑定的设备走云端。
- 本地服务与模型、工作流、GPU就绪后，只向本机ComfyUI提交一次。已提交的本地任务失败或回执未知不会再转云端提交。不会中断其他ComfyUI任务。
- 任务与生成步骤保存路由原因、配置签名、实际prompt_id、原始回图和合成回执。历史任务保持原路径；只重新合成不触发检测或重新生成。
- 当前仍需在小站选择原有云端连接作为后备，并保留原任务账号绑定。此功能不安装本地视觉分析模型，也不训练或自动下载厚涂权重。

## 本地后端

使用ComfyUI官方HTTP接口：`/system_stats`、`/models/{folder}`、`/object_info`、`/upload/image`、`/prompt`、`/history/{prompt_id}`、`/view`。只允许`http://127.0.0.1:端口`，禁止重定向；不把云端Key发送给本地服务。

配置位于应用私有`data/local-paint/config.json`。默认`{schemaVersion:1, mode:"auto", baseUrl:"http://127.0.0.1:8188", profile:null}`，因此没有模型时会明确走云端，不会假装启用本地模型。

未来接入真实模型时，可通过本站CSRF保护的`POST /api/local-paint`保存配置，`GET /api/local-paint`只返回安全状态、硬件和路由。修改配置要求当前无运行任务。配置是本机受信任的ComfyUI API工作流，不应导入来源不明的自定义节点或工作流。

`profile`需要：

- `id`、支持的`styles`（cos/anime）与`operations`（face/full-body，默认只支持face）；
- 经该模型、精度和分辨率实测的`requiredFreeVramBytes`、`requiredFreeRamBytes`与`maxPixels`；这里的门槛是配置值，不是本站自动认证的模型训练/显存证明；
- `modelFiles:[{folder,name}]`，和API工作流里实际使用的模型文件一致；
- `workflow`：ComfyUI导出的API格式；
- `bindings.image:{node,input}`、`bindings.prompt:{node,input}`，以及可选`bindings.context`和有序`bindings.references`；所有需要的上下文与参考图必须有映射，否则在上传前改走云端，不丢图；
- `outputNode`：唯一的SaveImage输出节点，本次输出必须只有一张图。

实际回传不提供模型权重身份时，`resolvedImageModel`保持未知。`requestedImageModel`记录配置的profile id；不能把模型文件存在当作厚涂效果已验收。

本地合成仍经过原有定位回贴、保护范围和原尺寸保存流程。模型与工作流的厚涂效果、身份保持和1–10强度需另外用真实样本验收。
