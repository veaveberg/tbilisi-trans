import { combineLocalizedGroups } from './localized-change-groups.js';
import { loopScheduleComparison, summarizeSchedule } from './schedule-summary.js';
const routeKinds = new Set(['routes', 'routes_details', 'polylines', 'schedules']);
const names = { routes: 'Route', routes_details: 'Route details', polylines: 'Geometry', schedules: 'Schedule' };
const stopList = new Intl.ListFormat('en');
export const inlineStopLimit = 4;
export const affectedStopName = stop => stop.directions?.length
    ? `${stop.name} (toward ${stopList.format(stop.directions)})`
    : stop.name;

const order = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export function combineRouteGroups(groups, locale) {
    const visible = combineLocalizedGroups(groups, locale);
    const byRoute = new Map();
    for (const group of visible) {
        const base = group.kind.replace(/_(en|ka)$/, '');
        if (!routeKinds.has(base)) continue;
        for (const change of group.changes) {
            // Unknown source identities stay separate rather than being joined
            // by a public route number that may belong to several services.
            const id = change.context?.route?.id || `${group.kind}:${change.id}`;
            if (!byRoute.has(id)) byRoute.set(id, []);
            byRoute.get(id).push({ base, change });
        }
    }
    const routes = [];
    for (const [id, members] of byRoute) {
        const primary = members.find(member => member.base === 'routes') || members.find(member => member.base === 'routes_details') || members[0];
        const context = { ...primary.change.context };
        context.relatedChanges = [...new Set(members.flatMap(member => member.change.context?.relatedChanges || []))].filter(kind => !routeKinds.has(kind));
        context.serviceChanged = members.some(member => member.base !== 'schedules');
        const missingStops = members.some(({ base, change }) => base === 'routes' && change.status === 'modified'
            && change.context?.entityAfter !== false && change.fields.some(field => field.field === 'stops' && field.before !== null && field.after === null));
        const isMissingRecord = ({ base, change }) => missingStops && base !== 'routes' && change.status === 'removed';
        const comparable = members.filter(member => !isMissingRecord(member));
        const fieldsOf = (key, source = comparable) => source.flatMap(({ base, change }) => (change[key] || []).map(field => ({ ...field, sourceKind: base, sourceLabel: `${names[base]}${['polylines', 'schedules'].includes(base) ? ` · ${change.id.slice(id.length + 1)}` : ''}` })));
        const fields = fieldsOf('fields').filter(field => !(missingStops && field.sourceKind === 'routes' && field.field === 'stops' && field.after === null));
        const missingFields = missingStops ? [
            ...fieldsOf('fields', members.filter(isMissingRecord)),
            ...fieldsOf('fields').filter(field => field.sourceKind === 'routes' && field.field === 'stops' && field.after === null)
        ] : [];
        const loop = loopScheduleComparison(fields);
        const schedules = comparable.filter(member => member.base === 'schedules');
        context.routeCoverageMissing = missingStops;
        context.scheduleChanged = schedules.length > 0;
        context.scheduleChangeTypes = loop ? ['modified'] : [...new Set(schedules.flatMap(({ change }) => {
            const days = change.fields.flatMap(field => summarizeSchedule(field)?.groups || []);
            return days.length
                ? days.map(day => day.before === null ? 'added' : day.after === null ? 'removed' : 'modified')
                : [change.status];
        }))];
        context.geometryChanged = comparable.some(member => member.base === 'polylines');
        for (const key of ['stopsAdded', 'stopsRemoved']) {
            const stops = new Map();
            for (const { change } of members) for (const stop of change.context?.[key] || []) {
                const previous = stops.get(stop.id);
                const directions = [...new Set([...(previous?.directions || []), ...(stop.directions || [])])];
                stops.set(stop.id, { ...stop, ...(directions.length ? { directions } : {}) });
            }
            context[key] = missingStops ? [] : [...stops.values()];
        }
        const stopCount = context.stopsAdded.length + context.stopsRemoved.length;
        context.labelOnly = context.serviceChanged && !context.scheduleChanged && !context.geometryChanged && !stopCount
            && members.every(({ base, change }) => change.status === 'modified' && change.fields.length
                && change.fields.every(field => (base === 'routes' && field.field === 'longName' && typeof field.before === 'string' && typeof field.after === 'string') || field.semantic === 'rename'));
        const notes = [];
        if (missingStops) {
            const missingTimetable = members.some(member => member.base === 'schedules' && isMissingRecord(member)) && schedules.length === 0;
            notes.push(`${primary.change.label} is still listed, but ${missingTimetable ? 'stop and timetable data is' : 'stop data is'} missing in this snapshot.`);
        }
        if (stopCount) {
            const describeStops = stops => stopCount <= inlineStopLimit
                ? stopList.format(stops.map(affectedStopName))
                : `${stops.length} ${stops.length === 1 ? 'stop' : 'stops'}`;
            const added = context.stopsAdded.length ? `Added ${describeStops(context.stopsAdded)}` : null;
            const removed = context.stopsRemoved.length ? `${added ? "no" : "No"} longer serving ${describeStops(context.stopsRemoved)}` : null;
            notes.push([added, removed].filter(Boolean).join(' and ') + '.');
        }
        if (loop?.origin) {
            notes.push(`Buses now start and end at ${loop.origin}. Departure times from there are unchanged.`);
        } else if (loop) {
            notes.push('Buses now return to their starting stop. Departure times from that stop are unchanged.');
        }
        for (const [type, note] of [['added', 'Schedule added.'], ['removed', 'Schedule removed.'], ['modified', 'Schedule changed.']]) {
            if (!loop && context.scheduleChangeTypes.includes(type)) notes.push(note);
        }
        const baseChanges = members.filter(member => member.base === 'routes');
        const baseFields = baseChanges.flatMap(member => member.change.fields);
        const fieldLabels = { shortName: 'Route number changed.', mode: 'Transport mode changed.' };
        const nameEdits = baseFields.filter(field => field.field === 'longName' && typeof field.before === 'string' && typeof field.after === 'string');
        if (context.labelOnly) {
            const languages = { en: 'English', ka: 'Georgian' };
            for (const { language } of nameEdits) {
                const label = languages[language] ? `${languages[language]} route` : 'Route';
                notes.push(`${label} label updated.`);
            }
            if (!nameEdits.length) notes.push('Destination label updated.');
        }
        for (const field of baseFields) if (fieldLabels[field.field]) notes.push(fieldLabels[field.field]);
        if (!notes.length && baseChanges.length && baseFields.some(field => !['longName', 'color', 'sourceRouteId'].includes(field.field))) {
            notes.push(primary.change.context?.description || 'Route information updated.');
        }
        if (context.geometryChanged && !stopCount) notes.push('Route path changed.');
        context.changeNotes = [...new Set(notes)];
        context.description = context.changeNotes.join(' ').replace(/\.$/, '');
        const status = baseChanges[0]?.change.status || 'modified';

        routes.push({
            id, label: primary.change.label, status, context,
            fields, technicalFields: [...fieldsOf('technicalFields', members), ...missingFields]
        });
    }
    routes.sort((a, b) => order.compare(a.context?.route?.shortName || a.label, b.context?.route?.shortName || b.label) || order.compare(a.id, b.id));
    return [
        ...visible.filter(group => group.kind.startsWith('stops_')),
        ...(routes.length ? [{ kind: `routes_${locale}`, changes: routes }] : []),
        ...visible.filter(group => !group.kind.startsWith('stops_') && !routeKinds.has(group.kind.replace(/_(en|ka)$/, '')))
    ];
}
