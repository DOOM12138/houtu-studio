# 完整ComfyUI离线组件

版本1.40.24。标准小包新增可选在线自动配置；完整离线包继续支持。用户选择只包含完整运行库，模型以后加入。本组件不包含厚涂基模、LoRA、Ollama或本地分析权重，也不代表全部AI功能已经本地化。

## 安装包

- 标准安装包保留原体积和行为，包含组件管理代码与固定来源清单。
- 全量离线包包含Full-Setup.exe和同目录comfyui-offline文件夹。解压整包后运行安装器，勿只复制EXE；安装器自动校验约2GB的原始官方运行库归档和解压器，然后安装独立Python、PyTorch、CUDA、ComfyUI源码与前端。
- 原NSIS单EXE容量有限，因此大载荷随完整安装包分开存放，不削弱原软件更新的尺寸／路径／签名摘要限制，也不把大包当作原自动更新ZIP。
- 只使用未修改的官方归档，不打包已使用的ComfyUI目录、用户输入、输出、登录、照片或私人节点配置。ComfyUI及各依赖的许可证保留在原归档内；本项目另附GPL及来源说明。

## 设置与硬件适配

设置→本地与云端→ComfyUI离线运行库。可安装、检测、启动、停止和打开本机网页。不会自动修改原云端账号、模型或旧任务。

自动模式先执行真实PyTorch CPU／CUDA运算。已确认CUDA、可用显存充足时使用NVIDIA；低于8GB总显存或可用显存不足5GB采用LOW_VRAM与CPU VAE，否则使用默认自动显存管理。GPU可用显存低于1GB或CUDA不可用时使用CPU。固定CUDA失败会暂停，不自动换路线；CPU模式不执行GPU探测运算。

AMD、Intel、无独显与不兼容CUDA驱动的Windows x64机器走CPU；此版本不声称提供这些厂商的原生GPU加速。系统至少需要足够内存才能加载运行库，单模型还必须单独测量峰值资源。2GB可用内存只是框架提交前下限，不是大模型运行保证。安装至少预留10GiB空间。

组件仅监听127.0.0.1。8188被其他服务占用时选择8189–8198，界面显示实际地址，不接管或停止已有ComfyUI。启用offline前端策略并禁用合作云端节点；不会绑定任何第三方账号。

模型未配置时，运行库可以启动和执行普通图片处理工作流，不能直接厚涂出图。CPU回退说明的是运行库，具体模型／小站生成路由要在后续登记和实测，不能用硬件模拟替代真实画质验收。

## 数据与生命周期

模型、输入、输出和用户工作流在data/local-components内。为解决嵌入式Python及TorchVision的Windows深目录限制，程序运行库安装在同盘Apps/HoutuLocalComponents下按数据目录标识隔离的短路径缓存；不可写时使用用户LocalAppData缓存。路径由程序生成并校验，回执不能指定任意目录，原始离线包及所有用户产物仍保留在data。关闭小站时尝试停止其自身启动的空闲组件；忙或无法确认队列时保留，不强杀。

覆盖安装相同版本会复用已核验的组件目录，重装和卸载均保留data与对应运行库缓存。具体物理路径可从组件状态／安装回执核对。当前CUDA 12.6为兼容基线；日志可能提示较新CUDA的性能建议，模型速度须在后续安装权重后实测，不能由框架测试推断。

停止前核对进程创建时间、Python路径、命令行与监听PID，并检查队列。不会停止外部安装的ComfyUI。中断安装保留last-install回执和暂存目录；不能把残缺目录报告为已安装。

## 项目构建

固定来源及SHA256见lib/comfy-runtime-lock.mjs。将核验过的归档与7zr放入项目runtime/comfyui-offline（Git忽略目录），或用scripts/build-comfy-offline.mjs --archive 文件 --extractor 文件 --output 目录生成同目录离线载荷。

scripts/build-installer.mjs --payload 已验证核心目录 --comfy-offline 构建全量安装器；默认不加该参数仍生成标准安装器。完整交付需把离线载荷与该安装器放在同一个目录，另附SHA256清单，可封装为支持大文件的ZIP。

真实验证需分别记录：NVIDIA CUDA、同机强制CPU、框架API工作流、完整安装／重装／卸载保留数据。AMD／Intel及其他显存档位若仅通过模拟选路，应明确标为未做对应显卡实机验证。

来源：[ComfyUI便携版](https://docs.comfy.org/installation/comfyui_portable_windows)、[官方v0.47.0](https://github.com/Comfy-Org/ComfyUI/releases/tag/v0.47.0)、[NSIS容量说明](https://nsis.sourceforge.io/Features)。
