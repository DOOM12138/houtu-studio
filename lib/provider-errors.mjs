const QUOTA_CODES=new Set(['insufficient_quota','Throttling.AllocationQuota','AllocationQuota.FreeTierOnly','PrepaidBillOverdue','PostpaidBillOverdue']);
export const isProviderQuota=code=>QUOTA_CODES.has(code);
export function providerErrorGuidance(status,code){
 if(isProviderQuota(code))return code==='AllocationQuota.FreeTierOnly'?'，该模型免费额度已耗尽且启用了用完即停；如需按量付费，请在服务控制台核对余额并关闭该模型的用完即停开关':code==='PrepaidBillOverdue'||code==='PostpaidBillOverdue'?'，服务返回欠费限制，请核对当前调用账号的可用余额与欠费状态':'，服务返回配额不足；请核对当前账号、地域及业务空间内该绘图或分析模型的分配额度、调用限额和可用余额。账户充值不等于提高模型配额';
 if(status===401)return '，请检查本套中转连接的地址与 Key';
 if(status===403)return '，服务拒绝访问；请核对该模型权限、业务空间授权及服务开通状态';
 return '';
}
