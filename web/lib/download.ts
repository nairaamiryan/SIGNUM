/** Makes the browser save `blob` as a file called `filename`. */
export function saveBlobAs(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Give the browser time to start the download before the address is released.
    setTimeout(() => URL.revokeObjectURL(url), 0);
}
