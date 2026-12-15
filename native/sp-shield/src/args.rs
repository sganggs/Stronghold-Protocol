//! 手写参数解析：支持 `--flag value` 与 `--flag=value`，布尔开关单独声明。

use std::collections::{HashMap, HashSet};
use std::str::FromStr;

#[derive(Default, Debug)]
pub struct Parsed {
    vals: HashMap<String, String>,
    flags: HashSet<String>,
}

/// `values`：需要取值的选项名（不含 `--`）；`bools`：开关名（不含 `--`）。
pub fn parse(argv: &[String], values: &[&str], bools: &[&str]) -> Result<Parsed, String> {
    let mut p = Parsed::default();
    let mut i = 0usize;
    while i < argv.len() {
        let tok = &argv[i];
        if !tok.starts_with("--") {
            return Err(format!("无法识别的参数: {tok}（所有选项都以 -- 开头）"));
        }
        let body = &tok[2..];
        let (name, inline) = match body.find('=') {
            Some(eq) => (&body[..eq], Some(body[eq + 1..].to_string())),
            None => (body, None),
        };
        if name == "help" {
            p.flags.insert("help".to_string());
            i += 1;
            continue;
        }
        if bools.contains(&name) {
            if inline.is_some() {
                return Err(format!("--{name} 是开关，不接受取值"));
            }
            p.flags.insert(name.to_string());
            i += 1;
            continue;
        }
        if values.contains(&name) {
            let val = match inline {
                Some(v) => v,
                None => {
                    if i + 1 >= argv.len() {
                        return Err(format!("--{name} 缺少取值"));
                    }
                    i += 1;
                    argv[i].clone()
                }
            };
            if p.vals.insert(name.to_string(), val).is_some() {
                return Err(format!("--{name} 重复出现"));
            }
            i += 1;
            continue;
        }
        return Err(format!("未知参数: --{name}"));
    }
    Ok(p)
}

impl Parsed {
    pub fn has(&self, name: &str) -> bool {
        self.flags.contains(name)
    }

    pub fn get(&self, name: &str) -> Option<&str> {
        self.vals.get(name).map(|s| s.as_str())
    }

    pub fn require(&self, name: &str) -> Result<&str, String> {
        self.get(name)
            .ok_or_else(|| format!("缺少必填参数 --{name}"))
    }

    pub fn num<T: FromStr>(&self, name: &str) -> Result<Option<T>, String> {
        match self.get(name) {
            None => Ok(None),
            Some(s) => s
                .parse::<T>()
                .map(Some)
                .map_err(|_| format!("--{name} 的取值不是合法数字: {s}")),
        }
    }

    pub fn num_or<T: FromStr>(&self, name: &str, default: T) -> Result<T, String> {
        Ok(self.num::<T>(name)?.unwrap_or(default))
    }
}
