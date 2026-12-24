/** The engine answered that it has no such job: deleted there, or past the time it keeps one. */
export class EngineJobMissingError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'EngineJobMissingError'
    }
}
