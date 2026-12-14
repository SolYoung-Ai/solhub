/**
 * 密码强度评估 —— 只做即时反馈，不替代服务端的 8 位下限。
 *
 * 判断依据是「长度 × 字符种类」，不引入字典库：
 * 这个站是独立开发者产品目录，账号价值低，用户更需要的是「知道该往哪儿加」，
 * 而不是一个可能误判的 zxcvbn 分数。要求太多反而会把用户推去用同一个密码。
 *
 * 评分：
 *   0 太短（< 8）      1 弱      2 中      3 强
 */
export type PwScore = 0 | 1 | 2 | 3;

export interface PwStrength {
  score: PwScore;
  /** 面向用户的等级文案（已按语言本地化） */
  label: string;
  /** 一句「怎么变强」的具体建议 */
  hint: string;
  /** 进度条要用的语义色变量名 */
  tone: "danger" | "warning" | "success";
}

/** 字符种类计数：小写 / 大写 / 数字 / 符号 / 非 ASCII（中文也算一类） */
function kindsOf(pw: string): number {
  let k = 0;
  if (/[a-z]/.test(pw)) k += 1;
  if (/[A-Z]/.test(pw)) k += 1;
  if (/[0-9]/.test(pw)) k += 1;
  if (/[^A-Za-z0-9]/.test(pw)) k += 1;
  return k;
}

export function passwordStrength(pw: string, en = false): PwStrength {
  const len = [...pw].length;
  if (len === 0) {
    return {
      score: 0,
      label: "",
      hint: en ? "At least 8 characters." : "至少 8 位。",
      tone: "danger",
    };
  }
  if (len < 8) {
    return {
      score: 0,
      label: en ? "Too short" : "太短",
      hint: en ? `Add ${8 - len} more character${8 - len > 1 ? "s" : ""}.` : `还差 ${8 - len} 位。`,
      tone: "danger",
    };
  }

  const kinds = kindsOf(pw);

  /* 长密码本身就够强：12 位以上即使只有两类，暴力空间也远大于 8 位四类 */
  if (len >= 16 || (len >= 12 && kinds >= 2)) {
    return {
      score: 3,
      label: en ? "Strong" : "强",
      hint: en ? "Good length and variety." : "长度与字符种类都够了。",
      tone: "success",
    };
  }
  if (len >= 10 && kinds >= 3) {
    return {
      score: 3,
      label: en ? "Strong" : "强",
      hint: en ? "Good length and variety." : "长度与字符种类都够了。",
      tone: "success",
    };
  }
  if (kinds >= 2) {
    return {
      score: 2,
      label: en ? "Fair" : "中",
      hint: en
        ? "Add one more character type, or make it longer."
        : "再加一类字符（大小写 / 数字 / 符号），或加长。",
      tone: "warning",
    };
  }
  return {
    score: 1,
    label: en ? "Weak" : "弱",
    hint: en
      ? "Only one character type. Mix letters with numbers or symbols."
      : "只有一类字符，混入数字或符号会更安全。",
    tone: "warning",
  };
}

/** 提交前的硬门槛：与服务端一致（最少 8 位）。返回 null 表示通过。 */
export function passwordProblem(pw: string, en = false): string | null {
  if ([...pw].length < 8) return en ? "Use at least 8 characters." : "密码至少 8 位。";
  return null;
}
