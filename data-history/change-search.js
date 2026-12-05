export function matchesChangeSearch(change, query, showTechnical = false) {
    if (!query) return true;
    const context = change.context || {};
    const route = context.route;
    const searchable = [
        change.label,
        route?.name,
        ...Object.values(context.names || {}),
        ...Object.values(context.namesBefore || {}),
        ...Object.values(context.namesAfter || {}),
        ...Object.values(context.routeNames || {}),
        ...[...(context.stopsAdded || []), ...(context.stopsRemoved || [])].map(stop => stop.name)
    ];
    const id = String(change.id || '').toLowerCase();
    if (id === query || (!route && id.split(':').at(-1) === query)) return true;
    if (showTechnical && id.includes(query)) return true;
    if (/^\d+$/.test(query)) return String(route?.shortName ?? change.label?.match(/^Route (\d+)$/i)?.[1] ?? '') === query;
    return searchable.some(value => typeof value === 'string' && value.toLowerCase().includes(query));
}
