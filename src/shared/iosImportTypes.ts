export interface IosUsbDevice {id:string;name:string;connection:'usb'}
export interface IosUsbMedia {id:string;name:string;size:number;kind:'video'|'image';modifiedAt?:number}
export interface IosUsbProgress {jobId:string;id:string;bytes:number;size:number;completed:number;total:number;status:'copying'|'done'|'error'|'cancelled'}
export interface IosReceiveFile {id:string;name:string;size:number;mimeType:string}
export interface IosReceiveRequest {sessionId:string;sender:{alias:string;ip:string};files:IosReceiveFile[]}
export interface IosStagedFile {id:string;name:string;size:number;source:'usb'|'wifi';imported:boolean;importSupported:boolean;savedPath:string}
export interface IosImportState {
  opened:boolean;enabled:boolean;projectTitle:string;destinationRoot:string;projectChanged:boolean;driverAvailable?:boolean;usbMessage?:string;
  devices:IosUsbDevice[];media:IosUsbMedia[];selectedDevice?:string;usbJobId?:string;usbProgress?:IosUsbProgress;
  interfaces:{name:string;address:string;netmask:string}[];
  wifi:{running:boolean;host?:string;port?:number;alias?:string;request?:IosReceiveRequest;receiving?:boolean;received?:number;total?:number};
  staged:IosStagedFile[];errors:string[];busyImport:boolean;
}
