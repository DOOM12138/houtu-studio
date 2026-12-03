import {AUTO_PART_VISIBILITY_POLICY} from '../public/retouch-agent-options.js';
export const PART_VISIBILITY_POLICY=AUTO_PART_VISIBILITY_POLICY;
export const independentParts=config=>config?.partVisibilityPolicy===PART_VISIBILITY_POLICY;
export function unavailablePart(item,reason='本图未可靠识别到此部位，跳过此项，其他已识别部位继续。'){
 return {...item,visible:false,decision:'keep',selection:null,suggestion:'',evidence:reason,partRecognition:{status:'unrecognized',reason},bodyPreference:{applicable:false,confidence:0,reasonCode:'not-visible',reason}};
}
export const independentPartInstructions=config=>independentParts(config)?'部位独立处理策略：脸部为优先观察和保留的精修对象；只识别到脸部也可继续，不要求腿、腰腹、手臂或衣料齐全。少什么就不做什么：未识别、不可见、遮挡或缺少可靠局部范围时，仅将该部位标为不处理并说明原因；其他已识别部位仍各自处理，手臂和腿不能捆绑跳过。没有识别到的部位不猜范围、不补画，不因单个部位缺失阻挡整张照片；这不是成片质量通过，实际执行的步骤仍须验收。':'';
