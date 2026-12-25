import React from 'react'
import './sidebar.css'

export default function Sidebar({ Shell, classes, custom, view }) {
    const isCustom = view === 'custom'

    return (
        <Shell sidebar title={isCustom ? 'Custom Rosters' : 'Rosters'}>
            <div className="sidebar-nav">
                <div hidden={isCustom}>{classes}</div>
                <div hidden={!isCustom}>{custom}</div>
            </div>
        </Shell>
    )
}
