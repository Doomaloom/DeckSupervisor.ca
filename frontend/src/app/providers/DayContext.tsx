import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
} from "react";
import { ReactReduxContext } from "react-redux";
import { daySelected } from "../../state/slices/selectionSlice";
import {
    getSelectedDay,
    setSelectedDay as setSelectedDayStorage,
} from "../../lib/storage/storage";
import { onStorageScopeChanged } from "../../lib/storage/storageScope";

type DayContextValue = {
    selectedDay: string;
    setSelectedDay: (day: string) => void;
};

const DayContext = createContext<DayContextValue | undefined>(undefined);

export function DayProvider({ children }: { children: React.ReactNode }) {
    const [selectedDay, setSelectedDayState] = useState(getSelectedDay());
    // The store is optional here: DayProvider also runs without a Provider (many tests, standalone fixtures).
    const reduxStore = useContext(ReactReduxContext)?.store;

    useEffect(() => {
        return onStorageScopeChanged(() => {
            setSelectedDayState(getSelectedDay());
        });
    }, []);

    const setSelectedDay = useCallback((day: string) => {
        setSelectedDayState(day);
        setSelectedDayStorage(day);
        // F4: the day has no storage event, so the provider tells the store. One dispatch, no event emitted,
        // nothing written back (the store never writes). A failing store must not break the setter.
        try {
            reduxStore?.dispatch(daySelected(day));
        } catch {
            // contained
        }
    }, [reduxStore]);

    const value = useMemo(
        () => ({
            selectedDay,
            setSelectedDay,
        }),
        [selectedDay, setSelectedDay],
    );

    return <DayContext.Provider value={value}>{children}</DayContext.Provider>;
}

export function useDay() {
    const context = useContext(DayContext);
    if (!context) {
        throw new Error("useDay must be used within DayProvider");
    }
    return context;
}
