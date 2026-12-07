// Representation switching reloads one complete model; no shared scene state.
export function selectRepresentation(config, search = '') {
  if (!Array.isArray(config?.models) || !config.models.length)
    throw new Error('表现形式配置需要至少一个模型。');
  const models = config.models;
  const ids = new Set();
  for (const model of models) {
    if (typeof model.id !== 'string' || !model.id || ids.has(model.id))
      throw new Error('表现形式 ID 缺失或重复。');
    ids.add(model.id);
    for (const key of ['asset','manifest']) {
      const path = model[key];
      if (typeof path !== 'string' || !path || /^(?:[a-z]+:|\/|\\)/i.test(path) ||
          path.split(/[\\/]/).includes('..'))
        throw new Error(`表现形式 ${model.id} 的 ${key} 需要 assets 内的相对路径。`);
    }
  }
  const requested = new URLSearchParams(search).get('model');
  return models.find(model => model.id === requested)
    || models.find(model => model.id === config.default)
    || models[0];
}

export function representationAssets(model, assetBase, pageUrl) {
  const base = new URL(assetBase, pageUrl);
  return {
    asset: new URL(model.asset, base).href,
    manifest: new URL(model.manifest, base).href,
  };
}

export function representationLink(id, currentUrl) {
  const url = new URL(currentUrl);
  url.searchParams.set('model', id);
  return url.href;
}
