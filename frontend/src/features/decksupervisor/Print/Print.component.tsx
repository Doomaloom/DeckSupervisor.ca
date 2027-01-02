import PrintPopupBlockedNotice from "../../../shared/components/PrintPopupBlockedNotice";

import { PageShell } from "../../../general-components";

import { useEffect, useState } from "react";
import { DayOneStatus, Library, type PrintProps } from "./Library";
import { Preview, usePreview } from "./Preview";

import Day1OptionsModal from "./Day1OptionsModal/Day1OptionsModal.component";

import InstructorOptionsModal from "./InstructorOptionsModal/InstructorOptionsModal.component";

import MasterlistOptionsModal from "./MasterlistOptionsModal/MasterlistOptionsModal.component";



import PrintUpdatesModal from "./PrintUpdatesModal/PrintUpdatesModal.component";

import SchematicOptionsModal from "./SchematicOptionsModal/SchematicOptionsModal.component";

import { SCHEMATIC_SCALE_MAX, SCHEMATIC_SCALE_MIN, SCHEMATIC_SCALE_STEP, usePrintLogic } from "./Print.logic";
export type PrintPageProps = PrintProps & {
    onProgressReady?: (sessionId: string, status: NonNullable<PrintProps["dayOneStatus"]> | null) => void;
};

function PrintPage({ onProgressReady, ...props }: PrintPageProps) {
    const viewModel = usePrintLogic();
    const sessionId = viewModel.currentSession?.id;
    const snapshot = viewModel.printSnapshot;
    useEffect(() => {
        if (sessionId) onProgressReady?.(sessionId, snapshot?.progress?.dayOneStatus ?? null);
    }, [sessionId, snapshot, onProgressReady]);
    const {
        setActiveModal,
        activeModal,
        currentSession,
        sessionTitle,
        isGuest,
        day1Options,
        masterlistFormatOptions,
        capabilities,
        workflowCapabilities,
        sessionAccessMode,
        schematicScalePercent,
        blockedPrintJob,
        clearBlockedPrintJob,
        handleToggleDay1Option,
        handleToggleMasterlistOption,
        handleChangeMasterlistLayout,
        handleChangeMasterlistAlphabeticalNameBasis,
        handleChangeMasterlistFontSize,
        handleChangeSchematicScale,
        handleResetSchematicScale,
        handlePrint,
        instructorNames,
        busyInstructors,
        isPrintingAllInstructors,
        instructorExtras,
        coverOrientation,
        instructorCoverOrientation,
        handlePrintAllInstructorSheets,
        handlePrintInstructorSheet,
        handleToggleInstructorCover,
        handleToggleInstructorCoverHighlight,
        setInstructorCoverOrientation,
        masterlistExtras,
        masterlistPreviewUrl,
        isMasterlistPreviewLoading,
        masterlistPreviewError,
        handleToggleMasterlistExtra,
        setCoverOrientation,
        handlePrintMasterlist,
        schematicOptions,
        schematicPreviewUrl,
        isSchematicPreviewLoading,
        schematicPreviewError,
        handleToggleSchematicHighlight,
        handleSelectSchematicOrientation,
        setSchematicOptions,
    } = viewModel;
    const blockedPrintNotice = blockedPrintJob
        ? (
            <PrintPopupBlockedNotice
                jobLabel={blockedPrintJob.jobLabel}
                pdfBlob={blockedPrintJob.pdfBlob}
                filename={blockedPrintJob.filename}
                onRetry={blockedPrintJob.retry}
                onDismiss={clearBlockedPrintJob}
            />
        )
        : null;

    const [start, setStart] = useState(0);
    const [combined, setCombined] = useState(true);
    const preview = usePreview(viewModel);
    const omitMasterlist = !preview.packSections.includes("Masterlist");
    const separateJobs = omitMasterlist ? "two" : "three";
    if (!viewModel.canPreview) return <p role="status">Open a supervisor session to use the print centre.</p>;
    const reader = <div className="grid min-w-0 gap-4">
        {blockedPrintNotice}
        <Preview preview={preview} start={activeModal === "day1" ? start : 0} />
        {activeModal === "day1" && <>
            <label className="grid gap-1 text-sm font-medium">Print jobs
                <select className="w-full rounded border border-secondary/25 bg-bg p-2"
                    value={combined ? "one" : separateJobs} onChange={event => setCombined(event.target.value === "one")}>
                    <option value="one">One combined job</option>
                    <option value={separateJobs}>{omitMasterlist ? "Two" : "Three"} separate jobs</option>
                </select>
            </label>
            {!combined && <p className="text-sm">Allow {separateJobs} popups to print each section separately.</p>}
            <DayOneStatus {...props} />
        </>}
    </div>;
    return (
        <PageShell id="print-page" data-component="print-page" className="min-w-0 gap-4 text-secondary">
            <Library key={viewModel.updateScope} {...props} model={viewModel} preview={preview} openPack={index => {
                setStart(index);
                setActiveModal("day1");
            }} />
            {activeModal === "updates" && (
                <PrintUpdatesModal
                    key={viewModel.updateScope}
                    sheets={viewModel.updateSheets}
                    sessionId={currentSession?.id ?? null}
                    sessionTitle={sessionTitle}
                    isGuest={isGuest}
                    onClose={() => setActiveModal(null)}
                />
            )}
            <Day1OptionsModal
                open={activeModal === "day1"}
                omitMasterlist={omitMasterlist}
                options={day1Options}
                formatOptions={masterlistFormatOptions}
                capabilities={capabilities}
                workflowCapabilities={workflowCapabilities}
                sessionAccessMode={sessionAccessMode}
                schematicScalePercent={schematicScalePercent}
                scaleMin={SCHEMATIC_SCALE_MIN}
                scaleMax={SCHEMATIC_SCALE_MAX}
                scaleStep={SCHEMATIC_SCALE_STEP}
                notice={reader}
                onClose={() => setActiveModal(null)}
                onToggle={handleToggleDay1Option}
                onToggleFormat={handleToggleMasterlistOption}
                onChangeLayout={handleChangeMasterlistLayout}
                onChangeAlphabeticalNameBasis={handleChangeMasterlistAlphabeticalNameBasis}
                onChangeFontSize={handleChangeMasterlistFontSize}
                onChangeSchematicScale={handleChangeSchematicScale}
                onResetSchematicScale={handleResetSchematicScale}
                onPrint={() => void viewModel.handlePrintDay1(combined)}
            />
            <InstructorOptionsModal
                open={activeModal === "instructors"}
                instructorNames={instructorNames}
                busyInstructors={busyInstructors}
                isPrintingAll={isPrintingAllInstructors}
                notice={reader}
                extras={instructorExtras}
                coverOrientation={instructorCoverOrientation}
                schematicScalePercent={schematicScalePercent}
                scaleMin={SCHEMATIC_SCALE_MIN}
                scaleMax={SCHEMATIC_SCALE_MAX}
                scaleStep={SCHEMATIC_SCALE_STEP}
                onClose={() => setActiveModal(null)}
                onPrintAll={handlePrintAllInstructorSheets}
                onPrintInstructor={handlePrintInstructorSheet}
                onToggleCover={handleToggleInstructorCover}
                onToggleCoverHighlight={handleToggleInstructorCoverHighlight}
                onSelectCoverOrientation={setInstructorCoverOrientation}
                onChangeSchematicScale={handleChangeSchematicScale}
                onResetSchematicScale={handleResetSchematicScale}
            />
            <MasterlistOptionsModal
                open={activeModal === "masterlist"}
                extras={masterlistExtras}
                coverOrientation={coverOrientation}
                schematicScalePercent={schematicScalePercent}
                scaleMin={SCHEMATIC_SCALE_MIN}
                scaleMax={SCHEMATIC_SCALE_MAX}
                scaleStep={SCHEMATIC_SCALE_STEP}
                formatOptions={masterlistFormatOptions}
                capabilities={capabilities}
                workflowCapabilities={workflowCapabilities}
                sessionAccessMode={sessionAccessMode}
                notice={reader}
                previewUrl={masterlistPreviewUrl}
                isPreviewLoading={isMasterlistPreviewLoading}
                previewError={masterlistPreviewError}
                onToggleFormat={handleToggleMasterlistOption}
                onChangeLayout={handleChangeMasterlistLayout}
                onChangeAlphabeticalNameBasis={handleChangeMasterlistAlphabeticalNameBasis}
                onChangeFontSize={handleChangeMasterlistFontSize}
                onClose={() => setActiveModal(null)}
                onToggle={handleToggleMasterlistExtra}
                onSelectCoverOrientation={setCoverOrientation}
                onChangeSchematicScale={handleChangeSchematicScale}
                onResetSchematicScale={handleResetSchematicScale}
                onPrint={handlePrintMasterlist}
            />
            <SchematicOptionsModal
                open={activeModal === "schematic"}
                options={schematicOptions}
                instructorNames={instructorNames}
                scalePercent={schematicScalePercent}
                scaleMin={SCHEMATIC_SCALE_MIN}
                scaleMax={SCHEMATIC_SCALE_MAX}
                scaleStep={SCHEMATIC_SCALE_STEP}
                notice={reader}
                previewUrl={schematicPreviewUrl}
                isPreviewLoading={isSchematicPreviewLoading}
                previewError={schematicPreviewError}
                onClose={() => setActiveModal(null)}
                onToggleHighlight={handleToggleSchematicHighlight}
                onSelectOrientation={handleSelectSchematicOrientation}
                onSelectInstructor={(value) =>
                    setSchematicOptions((current) => ({
                        ...current,
                        selectedInstructor: value,
                    }))}
                onChangeScale={handleChangeSchematicScale}
                onResetScale={handleResetSchematicScale}
                onPrint={handlePrint}
            />
        </PageShell>
    );
}

export default PrintPage;

