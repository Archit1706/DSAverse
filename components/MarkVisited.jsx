"use client";

import { useEffect } from 'react';
import { markVisited } from '@/lib/progress';

/** Records the visit that the review dashboard reads. Renders nothing. */
export default function MarkVisited({ route }) {
    useEffect(() => { markVisited(route); }, [route]);
    return null;
}
