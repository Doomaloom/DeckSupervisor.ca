/**
 * The one file in the Results module allowed to import supervisor code (enforced by `results-domain` in
 * scripts/check-dependency-direction.mjs). It re-exports, by name, only the Device Export services Results needs
 * for registry and identity work: the class package loader, the local registry store, the export types and the
 * result-registry matching helpers. Nothing else from `features/decksupervisor` may be imported anywhere in Results.
 * Re-exports keep the original module identities, so tests that mock the service modules by path still apply.
 */
export {loadExportCourses} from '../../decksupervisor/DeviceExport/services/loadExportCourses';
export {loadRegistry,saveRegistry,registryOwnerGuard,clearExportRegistries} from '../../decksupervisor/DeviceExport/services/exportStorage';
export {newRegistry,type ExportCourse,type ExportRegistry} from '../../decksupervisor/DeviceExport/services/exportPackage';
export {recoverRegistry,courseSourceId,studentMatchKey,matchesKey} from '../../decksupervisor/DeviceExport/services/resultRegistry';
