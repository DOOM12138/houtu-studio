import json, sys, torch
r = {"cudaAvailable": "--cpu" not in sys.argv and torch.cuda.is_available(), "torch": torch.__version__, "cudaBuild": torch.version.cuda, "cpuKernelPassed": bool(torch.equal(torch.arange(8) * 2, torch.tensor([0,2,4,6,8,10,12,14])))}
if r["cudaAvailable"]:
    try:
        p = torch.cuda.get_device_properties(0)
        x = torch.arange(8, device="cuda") * 2
        torch.cuda.synchronize()
        free, total = torch.cuda.mem_get_info(0)
        r.update({"name": p.name, "totalVramBytes": total, "freeVramBytes": free, "gpuKernelPassed": bool(torch.equal(x.cpu(), torch.tensor([0,2,4,6,8,10,12,14])))})
    except Exception:
        r.update({"cudaAvailable": False, "gpuKernelPassed": False})
print(json.dumps(r))
