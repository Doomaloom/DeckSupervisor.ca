import { formatLevelName } from "../../../../shared/levels/formatLevelName";
import { touchSelectClass } from "../../../../shared/components/formStyles";
import { levelOptionGroups } from "../../../../shared/levels/levelOptions";

type LevelSelectProps = {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    disabled?: boolean;
    id?: string;
    ariaLabel?: string;
};

function LevelSelect(
    { value, onChange, placeholder, disabled = false, id, ariaLabel }:
        LevelSelectProps,
) {
    // Store and show the spaced name the dropdown offers ("Splash 5"), and
    // show older compact values ("Splash5") the same way.
    const selected = formatLevelName(value);
    return (
        <select
            data-component="level-select"
            id={id}
            aria-label={ariaLabel}
            className={touchSelectClass}
            value={selected}
            onChange={(event) => onChange(event.target.value)}
            disabled={disabled}
        >
            {placeholder
                ? <option value="">{placeholder}</option>
                : <option value={selected}>{selected}</option>}
            {levelOptionGroups.map((group) => (
                <optgroup key={group.label} label={group.label}>
                    {group.options.map((option) => (
                        <option
                            key={`${group.label}-${option.value}`}
                            value={option.label}
                        >
                            {option.label}
                        </option>
                    ))}
                </optgroup>
            ))}
        </select>
    );
}

export default LevelSelect;
